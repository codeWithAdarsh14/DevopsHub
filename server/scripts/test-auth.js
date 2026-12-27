const assert = require('assert');
const crypto = require('crypto');

const env = require('../src/config/env');
const { prisma } = require('../src/config/prisma');
const app = require('../src/app');

const TAG = `d13s3-${crypto.randomUUID().slice(0, 8)}`;
const TEST_EMAIL = `${TAG}@test.local`;
const TEST_PASSWORD = `Aa1!${crypto.randomBytes(6).toString('hex')}`;

function extractRefreshCookie(res) {
  const setCookies =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie')].filter(Boolean);
  for (const header of setCookies) {
    if (header.startsWith('refreshToken=')) {
      return header.split(';')[0];
    }
  }
  return null;
}

async function api(baseUrl, method, path, { token, cookie, origin, referer, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cookie) headers.Cookie = cookie;
  if (origin !== undefined) headers.Origin = origin;
  if (referer !== undefined) headers.Referer = referer;

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json, cookie: extractRefreshCookie(res), headers: res.headers };
}

async function run() {
  const origNodeEnv = env.nodeEnv;
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  let createdUserId = null;

  try {
    // 1. Register new test user
    const regRes = await api(baseUrl, 'POST', '/api/auth/register', {
      body: { name: 'Auth Test User', email: TEST_EMAIL, password: TEST_PASSWORD },
    });
    assert.strictEqual(regRes.status, 201);
    assert.strictEqual(regRes.body.success, true);
    assert.ok(regRes.body.data.accessToken);
    assert.strictEqual(regRes.body.data.user.passwordHash, undefined);
    assert.strictEqual(regRes.body.data.user.role, 'USER');
    assert.ok(regRes.cookie);
    createdUserId = regRes.body.data.user.id;
    console.log('PASS 1: User registration returns 201, safe user, access token, and refresh cookie');

    // 2. Login with valid credentials
    const loginRes = await api(baseUrl, 'POST', '/api/auth/login', {
      body: { email: TEST_EMAIL, password: TEST_PASSWORD },
    });
    assert.strictEqual(loginRes.status, 200);
    assert.ok(loginRes.body.data.accessToken);
    assert.ok(loginRes.cookie);
    assert.strictEqual(loginRes.body.data.user.passwordHash, undefined);
    const accessToken = loginRes.body.data.accessToken;
    const refreshCookie1 = loginRes.cookie;
    console.log('PASS 2: Login succeeds and issues new access token and refresh cookie');

    // 3. Access /api/auth/me with access token (and reject unauthenticated)
    const meUnauth = await api(baseUrl, 'GET', '/api/auth/me');
    assert.strictEqual(meUnauth.status, 401);
    const meRes = await api(baseUrl, 'GET', '/api/auth/me', { token: accessToken });
    assert.strictEqual(meRes.status, 200);
    assert.strictEqual(meRes.body.data.user.id, createdUserId);
    assert.strictEqual(meRes.body.data.user.passwordHash, undefined);
    console.log('PASS 3: /api/auth/me requires valid access token and returns safe user');

    // 4. CSRF protection checks on refresh/logout
    const badOrigin = await api(baseUrl, 'POST', '/api/auth/refresh', {
      cookie: refreshCookie1,
      origin: 'https://evil.example.com',
    });
    assert.strictEqual(badOrigin.status, 403);

    const badReferer = await api(baseUrl, 'POST', '/api/auth/refresh', {
      cookie: refreshCookie1,
      referer: 'not-a-valid-url',
    });
    assert.strictEqual(badReferer.status, 403);

    env.nodeEnv = 'production';
    const missingOriginProd = await api(baseUrl, 'POST', '/api/auth/refresh', {
      cookie: refreshCookie1,
    });
    env.nodeEnv = origNodeEnv;
    assert.strictEqual(missingOriginProd.status, 403);
    console.log('PASS 4: CSRF check blocks untrusted Origin, malformed Referer, and missing Origin in production');

    // 5. Refresh session rotates refresh token and issues new access token
    const refreshRes = await api(baseUrl, 'POST', '/api/auth/refresh', {
      cookie: refreshCookie1,
      origin: env.clientOrigin,
    });
    assert.strictEqual(refreshRes.status, 200);
    assert.ok(refreshRes.body.data.accessToken);
    assert.ok(refreshRes.cookie);
    assert.notStrictEqual(refreshRes.cookie, refreshCookie1);
    const refreshCookie2 = refreshRes.cookie;

    // Reusing rotated old refresh token is rejected
    const reuseOld = await api(baseUrl, 'POST', '/api/auth/refresh', {
      cookie: refreshCookie1,
      origin: env.clientOrigin,
    });
    assert.strictEqual(reuseOld.status, 401);
    console.log('PASS 5: Refresh rotates token cleanly and rejects reuse of old token');

    // 6. Logout revokes active refresh token
    const logoutRes = await api(baseUrl, 'POST', '/api/auth/logout', {
      cookie: refreshCookie2,
      origin: env.clientOrigin,
    });
    assert.strictEqual(logoutRes.status, 200);

    const reuseAfterLogout = await api(baseUrl, 'POST', '/api/auth/refresh', {
      cookie: refreshCookie2,
      origin: env.clientOrigin,
    });
    assert.strictEqual(reuseAfterLogout.status, 401);
    console.log('PASS 6: Logout revokes refresh session and blocks subsequent refresh reuse');

    console.log('\nALL DAY 13 STAGE 3 AUTH LIFECYCLE TESTS PASSED!');
  } finally {
    env.nodeEnv = origNodeEnv;
    await new Promise((resolve) => server.close(resolve));
    if (createdUserId) {
      await prisma.refreshToken.deleteMany({ where: { userId: createdUserId } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: createdUserId } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error('AUTH TEST FAILED:', err);
  process.exit(1);
});
