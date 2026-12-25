/**
 * Repeatable integration tests for Day 7 Stage 5: GitHub Webhook Integration.
 *
 * Uses a temporary webhook secret and uniquely tagged temporary database records
 * cleaned up in finally.
 *
 * Run:
 *   npm run test:github:webhooks --prefix server
 */

const assert = require('assert');
const crypto = require('crypto');
const http = require('http');

const TEST_WEBHOOK_SECRET = crypto.randomBytes(32).toString('hex');
if (!process.env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET.length < 32) {
  process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
}
process.env.NODE_ENV = process.env.NODE_ENV || 'development';

const env = require('../src/config/env');
const app = require('../src/app');
const { prisma } = require('../src/config/prisma');
const {
  STALE_RECEIVED_LEASE_MS,
  claimDelivery,
  processWebhook,
} = require('../src/modules/github/webhook.service');

function signBody(rawBody, secret = TEST_WEBHOOK_SECRET) {
  return (
    'sha256=' +
    crypto.createHmac('sha256', secret).update(rawBody).digest('hex')
  );
}

function sendWebhook(server, { rawBody, signature = undefined, deliveryId = undefined, event = undefined }) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const buf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': buf.length,
    };
    if (signature !== undefined) headers['X-Hub-Signature-256'] = signature;
    if (deliveryId !== undefined) headers['X-GitHub-Delivery'] = deliveryId;
    if (event !== undefined) headers['X-GitHub-Event'] = event;

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: addr.port,
        path: '/api/github/webhooks',
        method: 'POST',
        headers,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(data);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, text: data, json });
        });
      }
    );
    req.on('error', reject);
    req.write(buf);
    req.end();
  });
}

function getJson(server, path) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const req = http.request(
      { hostname: '127.0.0.1', port: addr.port, path, method: 'GET' },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          resolve({ status: res.statusCode, json: JSON.parse(data) });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

async function run() {
  const savedSecret = env.githubWebhookSecret;
  env.githubWebhookSecret = TEST_WEBHOOK_SECRET;

  const server = app.listen(0);
  const tag = `gh_wh_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const createdUserIds = [];
  const createdDeliveryIds = [];
  const createdProjectIds = [];

  const extInst1 = 910000000000n + BigInt(Date.now() % 1000000);
  const extInst2 = 920000000000n + BigInt(Date.now() % 1000000);
  const extRepo1 = 930000000000n + BigInt(Date.now() % 1000000);
  const extRepo2 = 940000000000n + BigInt(Date.now() % 1000000);

  const mkDeliveryId = (label) => {
    const id = `${tag}_${label}`;
    createdDeliveryIds.push(id);
    return id;
  };

  try {
    // Seed user, two installations, and two linked projects
    const user = await prisma.user.create({
      data: { name: 'WH Tester', email: `${tag}@devopshub.test` },
      select: { id: true },
    });
    createdUserIds.push(user.id);

    const inst1 = await prisma.gitHubInstallation.create({
      data: {
        userId: user.id,
        installationId: extInst1,
        accountLogin: `${tag}-1`,
        accountType: 'Organization',
        repositorySelection: 'selected',
      },
    });
    const inst2 = await prisma.gitHubInstallation.create({
      data: {
        userId: user.id,
        installationId: extInst2,
        accountLogin: `${tag}-2`,
        accountType: 'Organization',
        repositorySelection: 'selected',
      },
    });

    const proj1 = await prisma.project.create({
      data: {
        userId: user.id,
        installationId: inst1.id,
        name: 'WH Project 1',
        githubRepoId: extRepo1,
        repoFullName: `${tag}/repo-1`,
      },
    });
    createdProjectIds.push(proj1.id);

    const proj2 = await prisma.project.create({
      data: {
        userId: user.id,
        installationId: inst2.id,
        name: 'WH Project 2',
        githubRepoId: extRepo2,
        repoFullName: `${tag}/repo-2`,
      },
    });
    createdProjectIds.push(proj2.id);

    // 1. Missing, malformed, invalid signature, and tampered body -> 401 (no DB write)
    const sampleBody = JSON.stringify({ action: 'created', installation: { id: Number(extInst1) } });
    const dSigFail = `${tag}_sig_fail`;
    assert.strictEqual((await sendWebhook(server, { rawBody: sampleBody, deliveryId: dSigFail, event: 'installation' })).status, 401);
    assert.strictEqual((await sendWebhook(server, { rawBody: sampleBody, signature: 'sha256=bad', deliveryId: dSigFail, event: 'installation' })).status, 401);
    assert.strictEqual((await sendWebhook(server, { rawBody: sampleBody, signature: signBody(sampleBody, 'wrong-secret'), deliveryId: dSigFail, event: 'installation' })).status, 401);
    const validSig = signBody(sampleBody);
    assert.strictEqual((await sendWebhook(server, { rawBody: sampleBody + ' ', signature: validSig, deliveryId: dSigFail, event: 'installation' })).status, 401);
    assert.strictEqual(await prisma.gitHubWebhookDelivery.findUnique({ where: { deliveryId: dSigFail } }), null);
    console.log('PASS 1: Missing, malformed, invalid signature & tampered body rejected (401) before DB writes');

    // 2. Missing delivery headers -> 400
    assert.strictEqual((await sendWebhook(server, { rawBody: sampleBody, signature: validSig, event: 'installation' })).status, 400);
    assert.strictEqual((await sendWebhook(server, { rawBody: sampleBody, signature: validSig, deliveryId: `${tag}_no_ev` })).status, 400);
    console.log('PASS 2: Missing delivery headers rejected (400)');

    // 3. Valid HMAC + installation.suspend -> updates suspendedAt
    const suspendBody = JSON.stringify({ action: 'suspend', installation: { id: Number(extInst1) } });
    const suspRes = await sendWebhook(server, {
      rawBody: suspendBody,
      signature: signBody(suspendBody),
      deliveryId: mkDeliveryId('suspend'),
      event: 'installation',
    });
    assert.strictEqual(suspRes.status, 200);
    assert.strictEqual(suspRes.json.data.status, 'PROCESSED');
    assert.ok((await prisma.gitHubInstallation.findUnique({ where: { id: inst1.id } })).suspendedAt);
    console.log('PASS 3: Valid installation.suspend processed');

    // 4. installation.unsuspend -> clears suspendedAt
    const unsuspendBody = JSON.stringify({ action: 'unsuspend', installation: { id: Number(extInst1) } });
    const unsuspRes = await sendWebhook(server, {
      rawBody: unsuspendBody,
      signature: signBody(unsuspendBody),
      deliveryId: mkDeliveryId('unsuspend'),
      event: 'installation',
    });
    assert.strictEqual(unsuspRes.status, 200);
    assert.strictEqual((await prisma.gitHubInstallation.findUnique({ where: { id: inst1.id } })).suspendedAt, null);
    console.log('PASS 4: Valid installation.unsuspend processed');

    // 5. Duplicate delivery & concurrent duplicate delivery
    const dupId = mkDeliveryId('dup');
    const dupBody = JSON.stringify({ action: 'added', installation: { id: Number(extInst1) }, repository_selection: 'all' });
    const dupSig = signBody(dupBody);
    const [d1, d2] = await Promise.all([
      sendWebhook(server, { rawBody: dupBody, signature: dupSig, deliveryId: dupId, event: 'installation_repositories' }),
      sendWebhook(server, { rawBody: dupBody, signature: dupSig, deliveryId: dupId, event: 'installation_repositories' }),
    ]);
    assert.strictEqual(d1.status, 200);
    assert.strictEqual(d2.status, 200);
    assert.strictEqual([d1.json.data.duplicate, d2.json.data.duplicate].filter((v) => v === false).length, 1);

    const dupAgain = await sendWebhook(server, { rawBody: dupBody, signature: dupSig, deliveryId: dupId, event: 'installation_repositories' });
    assert.strictEqual(dupAgain.status, 200);
    assert.strictEqual(dupAgain.json.data.duplicate, true);
    assert.strictEqual((await prisma.gitHubInstallation.findUnique({ where: { id: inst1.id } })).repositorySelection, 'all');
    console.log('PASS 5: installation_repositories.added & concurrent/repeat duplicate deliveries handled once');

    // 6. installation_repositories.removed with cross-installation isolation
    // inst1 tries to remove repo2 (which belongs to inst2!) AND repo1 (which belongs to inst1).
    const remBody = JSON.stringify({
      action: 'removed',
      installation: { id: Number(extInst1) },
      repositories_removed: [{ id: Number(extRepo1) }, { id: Number(extRepo2) }],
    });
    const remRes = await sendWebhook(server, {
      rawBody: remBody,
      signature: signBody(remBody),
      deliveryId: mkDeliveryId('repo_removed'),
      event: 'installation_repositories',
    });
    assert.strictEqual(remRes.status, 200);
    const p1After = await prisma.project.findUnique({ where: { id: proj1.id } });
    const p2After = await prisma.project.findUnique({ where: { id: proj2.id } });
    assert.strictEqual(p1After.githubRepoId, null, 'inst1 repo1 should be unlinked');
    assert.strictEqual(p2After.githubRepoId, extRepo2, 'inst2 repo2 MUST NOT be affected');
    console.log('PASS 6: installation_repositories.removed respects cross-installation isolation');

    // 7. installation.deleted -> sets removedAt; installation.created -> restores metadata without changing owner
    const delBody = JSON.stringify({ action: 'deleted', installation: { id: Number(extInst1) } });
    assert.strictEqual((await sendWebhook(server, { rawBody: delBody, signature: signBody(delBody), deliveryId: mkDeliveryId('del'), event: 'installation' })).status, 200);
    assert.ok((await prisma.gitHubInstallation.findUnique({ where: { id: inst1.id } })).removedAt);

    const createdBody = JSON.stringify({
      action: 'created',
      installation: {
        id: Number(extInst1),
        account: { id: 123456, login: `${tag}-recreated`, type: 'Organization' },
        repository_selection: 'selected',
      },
    });
    assert.strictEqual((await sendWebhook(server, { rawBody: createdBody, signature: signBody(createdBody), deliveryId: mkDeliveryId('created'), event: 'installation' })).status, 200);
    const inst1Recreated = await prisma.gitHubInstallation.findUnique({ where: { id: inst1.id } });
    assert.strictEqual(inst1Recreated.removedAt, null);
    assert.strictEqual(inst1Recreated.userId, user.id);
    assert.strictEqual(inst1Recreated.accountLogin, `${tag}-recreated`);
    console.log('PASS 7: installation.deleted and installation.created lifecycle verified');

    // 8. Unknown event handled safely
    const unkBody = JSON.stringify({ action: 'something', zen: 'Keep it logically awesome.' });
    const unkRes = await sendWebhook(server, {
      rawBody: unkBody,
      signature: signBody(unkBody),
      deliveryId: mkDeliveryId('unknown'),
      event: 'ping',
    });
    assert.strictEqual(unkRes.status, 200);
    assert.strictEqual(unkRes.json.data.outcome.reason, 'ignored_event');
    console.log('PASS 8: Unknown event safely acknowledged without corrupting DB');

    // 9. Invalid event payload marks delivery FAILED, then retry succeeds
    const retryId = mkDeliveryId('retry');
    const badEventBody = JSON.stringify({ action: 'suspend', installation: {} });
    const badRes = await sendWebhook(server, {
      rawBody: badEventBody,
      signature: signBody(badEventBody),
      deliveryId: retryId,
      event: 'installation',
    });
    assert.strictEqual(badRes.status, 400);
    const failedRec = await prisma.gitHubWebhookDelivery.findUnique({ where: { deliveryId: retryId } });
    assert.strictEqual(failedRec.status, 'FAILED');

    const fixedBody = JSON.stringify({ action: 'suspend', installation: { id: Number(extInst1) } });
    const retryRes = await sendWebhook(server, {
      rawBody: fixedBody,
      signature: signBody(fixedBody),
      deliveryId: retryId,
      event: 'installation',
    });
    assert.strictEqual(retryRes.status, 200);
    assert.strictEqual(retryRes.json.data.status, 'PROCESSED');
    console.log('PASS 9: Failed delivery recorded as FAILED and retried cleanly to PROCESSED');

    // 10. Existing health route regression & dedicated webhook rate limiter header
    const health = await getJson(server, '/api/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(suspRes.headers['ratelimit-limit'], '120', 'Webhook route must use dedicated 120-req webhookLimiter');
    console.log('PASS 10: Existing /api/health unaffected and webhook route uses dedicated 120-req limiter');

    // 11. Active RECEIVED delivery (within lease) is not reprocessed concurrently
    const activeRecvId = mkDeliveryId('active_recv');
    await prisma.gitHubWebhookDelivery.create({
      data: {
        deliveryId: activeRecvId,
        event: 'installation',
        action: 'suspend',
        installationId: extInst1,
        status: 'RECEIVED',
      },
    });
    const activeRecvRes = await sendWebhook(server, {
      rawBody: suspendBody,
      signature: signBody(suspendBody),
      deliveryId: activeRecvId,
      event: 'installation',
    });
    assert.strictEqual(activeRecvRes.status, 200);
    assert.strictEqual(activeRecvRes.json.data.duplicate, true);
    assert.strictEqual(activeRecvRes.json.data.status, 'RECEIVED');
    console.log('PASS 11: Active RECEIVED delivery within lease is not double-processed');

    // 12. Stale RECEIVED delivery (past lease) is atomically reclaimed & processed once
    const staleRecvId = mkDeliveryId('stale_recv');
    const staleTime = new Date(Date.now() - STALE_RECEIVED_LEASE_MS - 10 * 1000);
    await prisma.$executeRaw`
      INSERT INTO "GitHubWebhookDelivery" ("id", "deliveryId", "event", "action", "installationId", "status", "receivedAt", "updatedAt")
      VALUES (gen_random_uuid(), ${staleRecvId}, 'installation', 'suspend', ${extInst1}, 'RECEIVED'::"WebhookDeliveryStatus", ${staleTime}, ${staleTime})
    `;
    const [sr1, sr2] = await Promise.all([
      sendWebhook(server, {
        rawBody: suspendBody,
        signature: signBody(suspendBody),
        deliveryId: staleRecvId,
        event: 'installation',
      }),
      sendWebhook(server, {
        rawBody: suspendBody,
        signature: signBody(suspendBody),
        deliveryId: staleRecvId,
        event: 'installation',
      }),
    ]);
    assert.strictEqual(sr1.status, 200);
    assert.strictEqual(sr2.status, 200);
    assert.strictEqual([sr1.json.data.duplicate, sr2.json.data.duplicate].filter((v) => v === false).length, 1);
    const staleAfter = await prisma.gitHubWebhookDelivery.findUnique({ where: { deliveryId: staleRecvId } });
    assert.strictEqual(staleAfter.status, 'PROCESSED');
    assert.ok((await prisma.gitHubInstallation.findUnique({ where: { id: inst1.id } })).suspendedAt);
    console.log('PASS 12: Stale RECEIVED delivery reclaimed atomically once under concurrency');

    // 13. Reused deliveryId with mismatched X-GitHub-Event header rejected (409)
    const mismatchRes = await sendWebhook(server, {
      rawBody: dupBody,
      signature: dupSig,
      deliveryId: dupId,
      event: 'installation',
    });
    assert.strictEqual(mismatchRes.status, 409);
    console.log('PASS 13: Reused deliveryId with mismatched event header rejected (409)');

    // 14. Malformed JSON with valid signature returns 400 before DB write
    const malformedId = `${tag}_malformed_json`;
    const malformedRaw = '{invalid json';
    const malformedRes = await sendWebhook(server, {
      rawBody: malformedRaw,
      signature: signBody(malformedRaw),
      deliveryId: malformedId,
      event: 'installation',
    });
    assert.strictEqual(malformedRes.status, 400);
    assert.strictEqual(await prisma.gitHubWebhookDelivery.findUnique({ where: { deliveryId: malformedId } }), null);
    console.log('PASS 14: Malformed JSON with valid signature rejected (400) before DB write');

    // 15. Reused deliveryId with mismatched action under same event rejected (409)
    const actionMismatchBody = JSON.stringify({ action: 'unsuspend', installation: { id: Number(extInst1) } });
    const actionMismatchRes = await sendWebhook(server, {
      rawBody: actionMismatchBody,
      signature: signBody(actionMismatchBody),
      deliveryId: mkDeliveryId('suspend'),
      event: 'installation',
    });
    assert.strictEqual(actionMismatchRes.status, 409);
    console.log('PASS 15: Reused deliveryId with mismatched action under same event rejected (409)');

    // 16. Lease fencing: expired worker A cannot commit or clobber after worker B reclaims
    const fenceId = mkDeliveryId('fence');
    const fenceBody = JSON.stringify({ action: 'unsuspend', installation: { id: Number(extInst1) } });
    const workerAClaim = await claimDelivery({
      deliveryId: fenceId,
      event: 'installation',
      action: 'unsuspend',
      installationId: extInst1,
      repositoryId: null,
    });
    assert.strictEqual(workerAClaim.shouldProcess, true);

    const workerBRes = await processWebhook({
      rawBody: Buffer.from(fenceBody, 'utf8'),
      signatureHeader: signBody(fenceBody),
      deliveryId: fenceId,
      event: 'installation',
      receivedLeaseMs: -1000,
    });
    assert.strictEqual(workerBRes.status, 'PROCESSED');

    const staleCommitAttempt = await prisma.gitHubWebhookDelivery.updateMany({
      where: {
        id: workerAClaim.deliveryRecordId,
        status: 'RECEIVED',
        updatedAt: workerAClaim.leaseTimestamp,
      },
      data: { status: 'PROCESSED', processedAt: new Date() },
    });
    assert.strictEqual(staleCommitAttempt.count, 0, 'Stale worker A lease must be rejected');
    console.log('PASS 16: Lease fencing prevents stale worker A from committing after worker B reclaims');

    console.log('\nALL DAY 7 STAGE 5 GITHUB WEBHOOK TESTS PASSED!');
  } finally {
    env.githubWebhookSecret = savedSecret;
    await prisma.gitHubWebhookDelivery.deleteMany({
      where: { deliveryId: { in: createdDeliveryIds } },
    }).catch(() => {});
    await prisma.project.deleteMany({
      where: { id: { in: createdProjectIds } },
    }).catch(() => {});
    await prisma.user.deleteMany({
      where: { id: { in: createdUserIds } },
    }).catch(() => {});
    await prisma.$disconnect();
    server.close();
  }
}

run().catch((err) => {
  console.error('GITHUB WEBHOOK TEST FAILED:', err);
  process.exit(1);
});
