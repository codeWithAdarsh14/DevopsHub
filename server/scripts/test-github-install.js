/**
 * Repeatable integration tests for Day 7 Stage 3: GitHub App Installation Flow.
 *
 * Uses an ephemeral RSA keypair, mocked GitHub API fetch, and uniquely tagged
 * temporary database records cleaned up in finally.
 *
 * Run:
 *   npm run test:github:install --prefix server
 */

const assert = require('assert');
const crypto = require('crypto');
const http = require('http');

const { privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

if (!process.env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET.length < 32) {
  process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
}
process.env.NODE_ENV = process.env.NODE_ENV || 'development';

const env = require('../src/config/env');
const app = require('../src/app');
const { prisma } = require('../src/config/prisma');
const { signAccessToken, hashToken } = require('../src/utils/jwt');
const {
  getInstallationAccessToken,
  clearInstallationTokenCache,
} = require('../src/config/github');
const githubService = require('../src/modules/github/github.service');

function request(server, { method, path, token = null }) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;

    const req = http.request(
      { hostname: '127.0.0.1', port: addr.port, path, method, headers },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(data);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, json });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

function makeInstallationFetchMock(accountLogin = 'test-org', accountId = 5550001) {
  return async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      account: {
        id: accountId,
        login: accountLogin,
        type: 'Organization',
      },
      repository_selection: 'selected',
      suspended_at: null,
    }),
  });
}

async function run() {
  const savedGitHubEnv = {
    githubAppId: env.githubAppId,
    githubAppSlug: env.githubAppSlug,
    githubAppPrivateKey: env.githubAppPrivateKey,
    githubWebhookSecret: env.githubWebhookSecret,
  };
  env.githubAppId = '654321';
  env.githubAppSlug = 'devopshub-test-app';
  env.githubAppPrivateKey = privateKey;
  env.githubWebhookSecret = 'test-webhook-secret-placeholder';

  const server = app.listen(0);
  const tag = `gh_inst_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const createdUserIds = [];
  const extInstallId = String(700000000000n + BigInt(Date.now() % 1000000));
  const origFetch = globalThis.fetch;

  try {
    const createUser = async (label) => {
      const user = await prisma.user.create({
        data: { name: `GH ${label}`, email: `${tag}_${label}@devopshub.test` },
        select: { id: true },
      });
      createdUserIds.push(user.id);
      return { id: user.id, token: signAccessToken({ sub: user.id }) };
    };

    const userA = await createUser('userA');
    const userB = await createUser('userB');

    // 1. Unauthenticated installation URL request rejected
    const unauthUrl = await request(server, {
      method: 'GET',
      path: '/api/github/install/url',
    });
    assert.strictEqual(unauthUrl.status, 401);
    console.log('PASS 1: Unauthenticated /api/github/install/url rejected (401)');

    // 2. Valid installation URL and one-time state generation
    const urlRes = await request(server, {
      method: 'GET',
      path: '/api/github/install/url',
      token: userA.token,
    });
    assert.strictEqual(urlRes.status, 200);
    assert.ok(urlRes.json.data.url.startsWith('https://github.com/apps/devopshub-test-app/installations/new?state='));
    assert.ok(!urlRes.json.data.url.includes(privateKey.slice(0, 20)));
    const parsedState = new URL(urlRes.json.data.url).searchParams.get('state');
    assert.ok(parsedState && parsedState.length >= 32);

    // Confirm raw state is NOT stored in DB (only SHA-256 hash)
    const rawLookup = await prisma.gitHubInstallState.findUnique({
      where: { stateHash: parsedState },
    });
    assert.strictEqual(rawLookup, null);
    const hashLookup = await prisma.gitHubInstallState.findUnique({
      where: { stateHash: hashToken(parsedState) },
    });
    assert.ok(hashLookup && hashLookup.userId === userA.id);
    console.log('PASS 2: Valid installation URL generated & SHA-256 state bound to userA');

    // 3. Invalid installation_id rejected
    const badInstId = await request(server, {
      method: 'GET',
      path: `/api/github/install/callback?installation_id=abc&setup_action=install&state=${encodeURIComponent(parsedState)}`,
    });
    assert.strictEqual(badInstId.status, 400);
    console.log('PASS 3: Invalid installation_id rejected (400)');

    // 4. Successful callback & atomic concurrent replay protection
    globalThis.fetch = makeInstallationFetchMock(tag, 5550001);
    const [cb1, cb2] = await Promise.all([
      request(server, {
        method: 'GET',
        path: `/api/github/install/callback?installation_id=${extInstallId}&setup_action=install&state=${encodeURIComponent(parsedState)}&userId=${userB.id}`,
      }),
      request(server, {
        method: 'GET',
        path: `/api/github/install/callback?installation_id=${extInstallId}&setup_action=install&state=${encodeURIComponent(parsedState)}`,
      }),
    ]);
    const cbStatuses = [cb1.status, cb2.status].sort();
    assert.deepStrictEqual(cbStatuses, [200, 400], `Expected [200,400], got ${JSON.stringify(cbStatuses)}`);
    const winner = cb1.status === 200 ? cb1 : cb2;
    assert.strictEqual(winner.json.data.installation.installationId, extInstallId);
    assert.strictEqual(winner.json.data.installation.accountLogin, tag);

    // Confirm linked to userA (state owner), NOT query-param userB
    const dbInst = await prisma.gitHubInstallation.findUnique({
      where: { installationId: BigInt(extInstallId) },
    });
    assert.strictEqual(dbInst.userId, userA.id);
    const userADb = await prisma.user.findUnique({ where: { id: userA.id } });
    assert.strictEqual(userADb.githubUserId, null, 'Callback must not modify User OAuth fields');
    console.log('PASS 4: Callback linked to state userA, ignored query userId, blocked concurrent replay');

    // 5. Expired state rejected
    const expiredRaw = crypto.randomBytes(32).toString('base64url');
    await prisma.gitHubInstallState.create({
      data: {
        userId: userA.id,
        stateHash: hashToken(expiredRaw),
        expiresAt: new Date(Date.now() - 60 * 1000),
      },
    });
    const expRes = await request(server, {
      method: 'GET',
      path: `/api/github/install/callback?installation_id=${extInstallId}&setup_action=install&state=${encodeURIComponent(expiredRaw)}`,
    });
    assert.strictEqual(expRes.status, 400);
    console.log('PASS 5: Expired state rejected (400)');

    // 6. Duplicate installation reconnect by same user succeeds (200)
    const { url: urlA2 } = await githubService.createInstallationUrl(userA.id);
    const stateA2 = new URL(urlA2).searchParams.get('state');
    const dupSame = await request(server, {
      method: 'GET',
      path: `/api/github/install/callback?installation_id=${extInstallId}&setup_action=update&state=${encodeURIComponent(stateA2)}`,
    });
    assert.strictEqual(dupSame.status, 200);
    console.log('PASS 6: Duplicate installation update by owner succeeded (200)');

    // 7. Existing installation owned by userA rejected for userB (409)
    const { url: urlB } = await githubService.createInstallationUrl(userB.id);
    const stateB = new URL(urlB).searchParams.get('state');
    const crossOwner = await request(server, {
      method: 'GET',
      path: `/api/github/install/callback?installation_id=${extInstallId}&setup_action=install&state=${encodeURIComponent(stateB)}`,
    });
    assert.strictEqual(crossOwner.status, 409);
    const dbInstStillA = await prisma.gitHubInstallation.findUnique({
      where: { installationId: BigInt(extInstallId) },
    });
    assert.strictEqual(dbInstStillA.userId, userA.id);
    console.log('PASS 7: Cross-user installation claim blocked (409), ownership unchanged');

    // 8. Installation listing isolation
    const listA = await request(server, {
      method: 'GET',
      path: '/api/github/installations',
      token: userA.token,
    });
    const listB = await request(server, {
      method: 'GET',
      path: '/api/github/installations',
      token: userB.token,
    });
    assert.strictEqual(listA.status, 200);
    assert.strictEqual(listA.json.data.installations.length, 1);
    assert.strictEqual(listB.status, 200);
    assert.strictEqual(listB.json.data.installations.length, 0);
    console.log('PASS 8: Installation listing isolated per user');

    // 9. Unauthorized disconnect blocked (404)
    const unauthDel = await request(server, {
      method: 'DELETE',
      path: `/api/github/installations/${extInstallId}`,
      token: userB.token,
    });
    assert.strictEqual(unauthDel.status, 404);
    console.log('PASS 9: Unauthorized disconnect blocked (404)');

    // 10. Prime Stage 1 token cache, disconnect locally, verify removedAt set & cache invalidated
    let tokenFetchCalls = 0;
    const tokenMockFetch = async () => {
      tokenFetchCalls += 1;
      return {
        ok: true,
        status: 201,
        json: async () => ({
          token: `ghs_cache_test_${tokenFetchCalls}`,
          expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        }),
      };
    };
    const tokBefore = await getInstallationAccessToken(extInstallId, { fetchImpl: tokenMockFetch });
    assert.strictEqual(tokBefore, 'ghs_cache_test_1');

    const delOk = await request(server, {
      method: 'DELETE',
      path: `/api/github/installations/${extInstallId}`,
      token: userA.token,
    });
    assert.strictEqual(delOk.status, 200);
    assert.ok(delOk.json.data.installation.removedAt);

    // Subsequent listing excludes removed installation
    const listAAfter = await request(server, {
      method: 'GET',
      path: '/api/github/installations',
      token: userA.token,
    });
    assert.strictEqual(listAAfter.json.data.installations.length, 0);

    // Token cache was invalidated -> next fetch hits GitHub API again
    const tokAfter = await getInstallationAccessToken(extInstallId, { fetchImpl: tokenMockFetch });
    assert.strictEqual(tokAfter, 'ghs_cache_test_2');
    assert.strictEqual(tokenFetchCalls, 2);
    console.log('PASS 10: Local disconnect set removedAt, hid from active list, and invalidated token cache');

    // 11. Removed installation cannot be disconnected again (404)
    const doubleDel = await request(server, {
      method: 'DELETE',
      path: `/api/github/installations/${extInstallId}`,
      token: userA.token,
    });
    assert.strictEqual(doubleDel.status, 404);
    console.log('PASS 11: Repeated disconnect of removed installation rejected (404)');

    // 12. Unsupported setup_action & missing query params rejected (400)
    const badAction = await request(server, {
      method: 'GET',
      path: `/api/github/install/callback?installation_id=${extInstallId}&setup_action=delete&state=fake`,
    });
    assert.strictEqual(badAction.status, 400);
    const missingState = await request(server, {
      method: 'GET',
      path: `/api/github/install/callback?installation_id=${extInstallId}&setup_action=install`,
    });
    assert.strictEqual(missingState.status, 400);
    console.log('PASS 12: Unsupported setup_action and missing state rejected (400)');

    // 13. Reconnecting removed installation restores active status & updates suspendedAt
    const suspendedTimestamp = '2026-12-25T00:00:00.000Z';
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        account: { id: 5550001, login: tag, type: 'Organization' },
        repository_selection: 'all',
        suspended_at: suspendedTimestamp,
      }),
    });
    const { url: reconnectUrl } = await githubService.createInstallationUrl(userA.id);
    const reconnectState = new URL(reconnectUrl).searchParams.get('state');
    const reconnectRes = await request(server, {
      method: 'GET',
      path: `/api/github/install/callback?installation_id=${extInstallId}&setup_action=install&state=${encodeURIComponent(reconnectState)}`,
    });
    assert.strictEqual(reconnectRes.status, 200);
    assert.strictEqual(reconnectRes.json.data.installation.removedAt, null);
    assert.strictEqual(reconnectRes.json.data.installation.repositorySelection, 'all');
    assert.strictEqual(reconnectRes.json.data.installation.suspendedAt, suspendedTimestamp);
    console.log('PASS 13: Reconnect cleared removedAt and synced suspendedAt metadata');

    // 14. GitHub API failure leaves state consumed (prevents replay)
    globalThis.fetch = async () => {
      throw new Error('GitHub unreachable');
    };
    const { url: failUrl } = await githubService.createInstallationUrl(userA.id);
    const failState = new URL(failUrl).searchParams.get('state');
    const apiDownRes = await request(server, {
      method: 'GET',
      path: `/api/github/install/callback?installation_id=${extInstallId}&setup_action=update&state=${encodeURIComponent(failState)}`,
    });
    assert.strictEqual(apiDownRes.status, 502);
    const replayAfterFail = await request(server, {
      method: 'GET',
      path: `/api/github/install/callback?installation_id=${extInstallId}&setup_action=update&state=${encodeURIComponent(failState)}`,
    });
    assert.strictEqual(replayAfterFail.status, 400);
    console.log('PASS 14: GitHub API failure returns 502 and state remains consumed (no replay)');

    // 15. Concurrent callbacks for same NEW installation by two different users -> [200, 409]
    const raceInstId = String(BigInt(extInstallId) + 55n);
    globalThis.fetch = makeInstallationFetchMock(`${tag}-race`, 5550099);
    const { url: raceUrlA } = await githubService.createInstallationUrl(userA.id);
    const { url: raceUrlB } = await githubService.createInstallationUrl(userB.id);
    const raceStateA = new URL(raceUrlA).searchParams.get('state');
    const raceStateB = new URL(raceUrlB).searchParams.get('state');
    const [raceA, raceB] = await Promise.all([
      request(server, {
        method: 'GET',
        path: `/api/github/install/callback?installation_id=${raceInstId}&setup_action=install&state=${encodeURIComponent(raceStateA)}`,
      }),
      request(server, {
        method: 'GET',
        path: `/api/github/install/callback?installation_id=${raceInstId}&setup_action=install&state=${encodeURIComponent(raceStateB)}`,
      }),
    ]);
    assert.deepStrictEqual([raceA.status, raceB.status].sort(), [200, 409]);
    console.log('PASS 15: Concurrent cross-user claim for new installation -> [200, 409]');

    // 16. Concurrent duplicate disconnect -> [200, 404]
    const [del1, del2] = await Promise.all([
      request(server, {
        method: 'DELETE',
        path: `/api/github/installations/${extInstallId}`,
        token: userA.token,
      }),
      request(server, {
        method: 'DELETE',
        path: `/api/github/installations/${extInstallId}`,
        token: userA.token,
      }),
    ]);
    assert.deepStrictEqual([del1.status, del2.status].sort(), [200, 404]);
    console.log('PASS 16: Concurrent duplicate disconnect -> [200, 404]');

    console.log('\nALL DAY 7 STAGE 3 GITHUB INSTALLATION TESTS PASSED!');
  } finally {
    globalThis.fetch = origFetch;
    clearInstallationTokenCache();
    Object.assign(env, savedGitHubEnv);
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    await prisma.$disconnect();
    server.close();
  }
}

run().catch((err) => {
  console.error('GITHUB INSTALL TEST FAILED:', err);
  process.exit(1);
});
