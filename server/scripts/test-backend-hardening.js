const assert = require('assert');
const { prisma } = require('../src/config/prisma');
const app = require('../src/app');
const AppError = require('../src/utils/appError');
const { mapError } = require('../src/middleware/errorHandler');
const projectService = require('../src/modules/projects/project.service');
const adminService = require('../src/modules/admin/admin.service');

async function run() {
  // 1. Verify errorHandler mappings (transient DB -> 503, others preserved)
  const p2028 = mapError({
    code: 'P2028',
    message: 'Transaction expired against postgres://secret:pass@db.internal:5432/app',
  });
  assert.strictEqual(p2028.statusCode, 503);
  assert.strictEqual(p2028.message.includes('secret'), false);
  assert.strictEqual(p2028.message.includes('postgres://'), false);

  const initErr = new Error('Can\'t reach database server at postgres://user:pw@host:5432');
  initErr.name = 'PrismaClientInitializationError';
  const mappedInit = mapError(initErr);
  assert.strictEqual(mappedInit.statusCode, 503);
  assert.strictEqual(mappedInit.message.includes('pw'), false);
  assert.strictEqual(mappedInit.message.includes('postgres://'), false);

  assert.strictEqual(mapError({ code: 'P2002' }).statusCode, 409);
  assert.strictEqual(mapError({ code: 'P2025' }).statusCode, 404);
  assert.strictEqual(mapError({ code: 'P2003' }).statusCode, 409);
  assert.strictEqual(mapError(new AppError('Forbidden', 403)).statusCode, 403);
  assert.strictEqual(mapError(new AppError('Bad input', 400)).statusCode, 400);
  const syntaxErr = new SyntaxError('Unexpected token');
  syntaxErr.status = 400;
  syntaxErr.body = '{bad';
  assert.strictEqual(mapError(syntaxErr).statusCode, 400);
  console.log('PASS 1: Error mappings (P2028/init->503, P2002/P2003->409, P2025->404, 4xx preserved, no leaks)');

  // 2. Verify transaction timeout options passed by removeMember, transferOwnership, updateUserPlatformRole
  const origTx = prisma.$transaction;
  const recordedOptions = [];
  prisma.$transaction = async (_fn, opts) => {
    recordedOptions.push(opts);
    throw new AppError('intercepted', 418);
  };

  try {
    await projectService.removeMember('p1', 'm1', 'OWNER').catch(() => {});
    await projectService.transferOwnership('p1', 'u1', 'u2').catch(() => {});
    await adminService.updateUserPlatformRole('a1', 'u2', 'SUPER_ADMIN').catch(() => {});
  } finally {
    prisma.$transaction = origTx;
  }

  assert.strictEqual(recordedOptions.length, 3);
  for (const opts of recordedOptions) {
    assert.deepStrictEqual(opts, { maxWait: 10000, timeout: 15000 });
  }
  console.log('PASS 2: removeMember, transferOwnership, updateUserPlatformRole pass { maxWait: 10000, timeout: 15000 }');

  // 3. Verify security headers on normal (200) and error (404) responses, plus CORS intact
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const okRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.strictEqual(okRes.status, 200);
    assert.strictEqual(okRes.headers.get('x-content-type-options'), 'nosniff');
    assert.strictEqual(okRes.headers.get('x-frame-options'), 'DENY');
    assert.strictEqual(okRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.strictEqual(okRes.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    assert.strictEqual(okRes.headers.get('access-control-allow-credentials'), 'true');

    const errRes = await fetch(`${baseUrl}/api/nonexistent-route`);
    assert.strictEqual(errRes.status, 404);
    assert.strictEqual(errRes.headers.get('x-content-type-options'), 'nosniff');
    assert.strictEqual(errRes.headers.get('x-frame-options'), 'DENY');
    assert.strictEqual(errRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    const errBody = await errRes.json();
    assert.strictEqual(errBody.success, false);
    console.log('PASS 3: Security headers present on 200 and 404 responses; CORS intact');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  console.log('\nALL DAY 13 STAGE 2 BACKEND HARDENING TESTS PASSED!');
}

run().catch((err) => {
  console.error('HARDENING TEST FAILED:', err);
  process.exit(1);
});
