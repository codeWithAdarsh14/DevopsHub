/**
 * Repeatable Day 8 Stage 6 cross-module GitHub integration & security E2E tests.
 *
 * Exercises the full lifecycle across auth, RBAC, projects, GitHub App config,
 * installation callbacks, repository linking, and webhooks.
 *
 * Run:
 *   npm run test:github:e2e --prefix server
 */

const assert = require('assert');
const crypto = require('crypto');
const http = require('http');

const { privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const TEST_WEBHOOK_SECRET = crypto.randomBytes(32).toString('hex');

if (!process.env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET.length < 32) {
  process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
}
process.env.NODE_ENV = process.env.NODE_ENV || 'development';

const env = require('../src/config/env');
const app = require('../src/app');
const { prisma } = require('../src/config/prisma');
const { signAccessToken } = require('../src/utils/jwt');
const { clearInstallationTokenCache } = require('../src/config/github');

function request(server, { method, path, token = null, body = null, rawBody = null, headers = {} }) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const buf =
      rawBody !== null
        ? Buffer.isBuffer(rawBody)
          ? rawBody
          : Buffer.from(rawBody, 'utf8')
        : body !== null
          ? Buffer.from(JSON.stringify(body), 'utf8')
          : null;

    const reqHeaders = { ...headers };
    if (token) reqHeaders.Authorization = `Bearer ${token}`;
    if (buf !== null) {
      reqHeaders['Content-Type'] = reqHeaders['Content-Type'] || 'application/json';
      reqHeaders['Content-Length'] = buf.length;
    }

    const req = http.request(
      { hostname: '127.0.0.1', port: addr.port, path, method, headers: reqHeaders },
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
    if (buf !== null) req.write(buf);
    req.end();
  });
}

function signWebhookBody(rawBody) {
  return (
    'sha256=' +
    crypto.createHmac('sha256', TEST_WEBHOOK_SECRET).update(rawBody).digest('hex')
  );
}

async function run() {
  const savedGitHubEnv = {
    githubAppId: env.githubAppId,
    githubAppSlug: env.githubAppSlug,
    githubAppPrivateKey: env.githubAppPrivateKey,
    githubWebhookSecret: env.githubWebhookSecret,
  };
  env.githubAppId = '777111';
  env.githubAppSlug = 'devopshub-e2e-app';
  env.githubAppPrivateKey = privateKey;
  env.githubWebhookSecret = TEST_WEBHOOK_SECRET;

  const server = app.listen(0);
  const tag = `gh_e2e_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const createdUserIds = [];
  const createdProjectIds = [];
  const createdDeliveryIds = [];
  const origFetch = globalThis.fetch;
  const origLog = console.log;
  const origErr = console.error;
  const capturedLogs = [];

  console.log = (...args) => capturedLogs.push(args.join(' '));
  console.error = (...args) => capturedLogs.push(args.join(' '));

  const extInstA = String(950000000000n + BigInt(Date.now() % 1000000));
  const extInstB = String(960000000000n + BigInt(Date.now() % 1000000));
  const repoAId = Number(970000000000n + BigInt(Date.now() % 1000000)) % 2000000000;
  const repoBId = repoAId + 1;
  const fakeTokenA = 'ghs_e2e_token_A_secret';
  const fakeTokenB = 'ghs_e2e_token_B_secret';

  let tokenFetchCount = 0;
  globalThis.fetch = async (url) => {
    if (url.includes(`/app/installations/${extInstA}/access_tokens`)) {
      tokenFetchCount += 1;
      return {
        ok: true,
        status: 201,
        json: async () => ({
          token: fakeTokenA,
          expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        }),
      };
    }
    if (url.includes(`/app/installations/${extInstB}/access_tokens`)) {
      return {
        ok: true,
        status: 201,
        json: async () => ({
          token: fakeTokenB,
          expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        }),
      };
    }
    if (url.includes(`/app/installations/${extInstA}`)) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          account: { id: 444001, login: `${tag}-org-a`, type: 'Organization' },
          repository_selection: 'selected',
          suspended_at: null,
        }),
      };
    }
    if (url.includes(`/app/installations/${extInstB}`)) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          account: { id: 444002, login: `${tag}-org-b`, type: 'Organization' },
          repository_selection: 'all',
          suspended_at: null,
        }),
      };
    }
    if (url.includes('/installation/repositories')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          total_count: 2,
          repositories: [
            {
              id: repoAId,
              name: 'e2e-api',
              full_name: `${tag}/e2e-api`,
              private: true,
              html_url: `https://github.com/${tag}/e2e-api`,
              default_branch: 'main',
              owner: { login: `${tag}-org-a` },
            },
            {
              id: repoBId,
              name: 'e2e-ui',
              full_name: `${tag}/e2e-ui`,
              private: false,
              html_url: `https://github.com/${tag}/e2e-ui`,
              default_branch: 'main',
              owner: { login: `${tag}-org-b` },
            },
          ],
        }),
      };
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const createUser = async (label) => {
      const u = await prisma.user.create({
        data: { name: `E2E ${label}`, email: `${tag}_${label}@devopshub.test` },
        select: { id: true },
      });
      createdUserIds.push(u.id);
      return { id: u.id, token: signAccessToken({ sub: u.id }) };
    };

    const userA = await createUser('userA');
    const userB = await createUser('userB');
    const memberA = await createUser('memberA');

    // 1. User A & User B install GitHub App via install/url -> install/callback
    const urlA = await request(server, { method: 'GET', path: '/api/github/install/url', token: userA.token });
    assert.strictEqual(urlA.status, 200);
    const stateA = new URL(urlA.json.data.url).searchParams.get('state');
    const cbA = await request(server, {
      method: 'GET',
      path: `/api/github/install/callback?installation_id=${extInstA}&setup_action=install&state=${encodeURIComponent(stateA)}`,
    });
    assert.strictEqual(cbA.status, 200);
    const instAUuid = cbA.json.data.installation.id;

    const urlB = await request(server, { method: 'GET', path: '/api/github/install/url', token: userB.token });
    const stateB = new URL(urlB.json.data.url).searchParams.get('state');
    const cbB = await request(server, {
      method: 'GET',
      path: `/api/github/install/callback?installation_id=${extInstB}&setup_action=install&state=${encodeURIComponent(stateB)}`,
    });
    assert.strictEqual(cbB.status, 200);
    origLog('PASS 1: Users A and B connected separate GitHub installations');

    // 2. User A lists repos, creates project, adds MEMBER, links repo (MEMBER blocked, OWNER succeeds)
    const reposA = await request(server, {
      method: 'GET',
      path: `/api/github/installations/${extInstA}/repositories`,
      token: userA.token,
    });
    assert.strictEqual(reposA.status, 200);
    assert.ok(!reposA.text.includes(fakeTokenA));

    const createProj = await request(server, {
      method: 'POST',
      path: '/api/projects',
      token: userA.token,
      body: {
        name: 'E2E Project',
        repoFullName: `${tag}/placeholder`,
        githubRepoId: String(repoAId + 999),
      },
    });
    assert.strictEqual(createProj.status, 201);
    const projectId = createProj.json.data.project.id;
    createdProjectIds.push(projectId);

    await request(server, {
      method: 'POST',
      path: `/api/projects/${projectId}/members`,
      token: userA.token,
      body: { userId: memberA.id, role: 'MEMBER' },
    });

    const memberLink = await request(server, {
      method: 'PUT',
      path: `/api/projects/${projectId}/repository`,
      token: memberA.token,
      body: { installationId: extInstA, repositoryId: String(repoAId) },
    });
    assert.strictEqual(memberLink.status, 403);

    const ownerLink = await request(server, {
      method: 'PUT',
      path: `/api/projects/${projectId}/repository`,
      token: userA.token,
      body: { installationId: extInstA, repositoryId: String(repoAId) },
    });
    assert.strictEqual(ownerLink.status, 200);
    assert.strictEqual(ownerLink.json.data.project.githubRepoId, String(repoAId));
    origLog('PASS 2: Repo linked by OWNER; MEMBER blocked (403); token not exposed');

    // 3. Webhook suspends installation -> cache invalidated, repo listing 409, createProject 409
    const suspBody = JSON.stringify({ action: 'suspend', installation: { id: Number(extInstA) } });
    const suspDeliveryId = `${tag}_susp`;
    createdDeliveryIds.push(suspDeliveryId);
    const suspWh = await request(server, {
      method: 'POST',
      path: '/api/github/webhooks',
      rawBody: suspBody,
      headers: {
        'X-Hub-Signature-256': signWebhookBody(suspBody),
        'X-GitHub-Delivery': suspDeliveryId,
        'X-GitHub-Event': 'installation',
      },
    });
    assert.strictEqual(suspWh.status, 200);

    const repoWhileSusp = await request(server, {
      method: 'GET',
      path: `/api/github/installations/${extInstA}/repositories`,
      token: userA.token,
    });
    assert.strictEqual(repoWhileSusp.status, 409);

    const createWithSusp = await request(server, {
      method: 'POST',
      path: '/api/projects',
      token: userA.token,
      body: {
        name: 'Susp Proj',
        repoFullName: `${tag}/susp`,
        githubRepoId: String(repoAId + 888),
        installationId: instAUuid,
      },
    });
    assert.strictEqual(createWithSusp.status, 409);
    origLog('PASS 3: Suspended installation blocks repo listing & createProject (409)');

    // 4. Webhook unsuspends installation -> token re-fetched (not stale), repo listing 200
    const unsuspBody = JSON.stringify({ action: 'unsuspend', installation: { id: Number(extInstA) } });
    const unsuspDeliveryId = `${tag}_unsusp`;
    createdDeliveryIds.push(unsuspDeliveryId);
    assert.strictEqual(
      (
        await request(server, {
          method: 'POST',
          path: '/api/github/webhooks',
          rawBody: unsuspBody,
          headers: {
            'X-Hub-Signature-256': signWebhookBody(unsuspBody),
            'X-GitHub-Delivery': unsuspDeliveryId,
            'X-GitHub-Event': 'installation',
          },
        })
      ).status,
      200
    );
    const countBeforeUnsusp = tokenFetchCount;
    const repoAfterUnsusp = await request(server, {
      method: 'GET',
      path: `/api/github/installations/${extInstA}/repositories`,
      token: userA.token,
    });
    assert.strictEqual(repoAfterUnsusp.status, 200);
    assert.strictEqual(tokenFetchCount, countBeforeUnsusp + 1, 'Cache must have been invalidated on suspend');
    origLog('PASS 4: Unsuspend restores access and fetches fresh installation token');

    // 5. Webhook installation_repositories.removed unlinks matching repo cleanly
    const remRepoBody = JSON.stringify({
      action: 'removed',
      installation: { id: Number(extInstA) },
      repositories_removed: [{ id: repoAId }],
    });
    const remDeliveryId = `${tag}_rem_repo`;
    createdDeliveryIds.push(remDeliveryId);
    assert.strictEqual(
      (
        await request(server, {
          method: 'POST',
          path: '/api/github/webhooks',
          rawBody: remRepoBody,
          headers: {
            'X-Hub-Signature-256': signWebhookBody(remRepoBody),
            'X-GitHub-Delivery': remDeliveryId,
            'X-GitHub-Event': 'installation_repositories',
          },
        })
      ).status,
      200
    );
    const projUnlinked = await prisma.project.findUnique({ where: { id: projectId } });
    assert.strictEqual(projUnlinked.githubRepoId, null);
    assert.strictEqual(projUnlinked.installationId, null);
    origLog('PASS 5: installation_repositories.removed unlinked project repository');

    // 6. Disconnect installation -> createProject with removed installation rejected (404)
    const discRes = await request(server, {
      method: 'DELETE',
      path: `/api/github/installations/${extInstA}`,
      token: userA.token,
    });
    assert.strictEqual(discRes.status, 200);

    const createWithRemoved = await request(server, {
      method: 'POST',
      path: '/api/projects',
      token: userA.token,
      body: {
        name: 'Rem Proj',
        repoFullName: `${tag}/rem`,
        githubRepoId: String(repoAId + 777),
        installationId: instAUuid,
      },
    });
    assert.strictEqual(createWithRemoved.status, 404);
    origLog('PASS 6: Removed installation rejected on createProject (404)');

    // 7. Production error masking hides internal 500 details
    const prevNodeEnv = env.nodeEnv;
    env.nodeEnv = 'production';
    globalThis.fetch = async () => {
      throw new Error('SENSITIVE_UPSTREAM_INTERNAL_URL_AND_KEY');
    };
    clearInstallationTokenCache();
    const prodErrRes = await request(server, {
      method: 'GET',
      path: `/api/github/installations/${extInstB}/repositories`,
      token: userB.token,
    });
    env.nodeEnv = prevNodeEnv;
    assert.strictEqual(prodErrRes.status, 502);
    assert.ok(!prodErrRes.text.includes('SENSITIVE_UPSTREAM_INTERNAL_URL_AND_KEY'));
    origLog('PASS 7: Upstream failure never leaks internal details');

    // 8. Verify zero secret leakage across all captured logs
    const allLogs = capturedLogs.join('\n');
    assert.ok(!allLogs.includes(fakeTokenA));
    assert.ok(!allLogs.includes(fakeTokenB));
    assert.ok(!allLogs.includes(privateKey.slice(0, 30)));
    assert.ok(!allLogs.includes(TEST_WEBHOOK_SECRET));
    origLog('PASS 8: Zero secrets, tokens, or private keys leaked in logs');

    origLog('\nALL DAY 8 STAGE 6 CROSS-MODULE E2E TESTS PASSED!');
  } finally {
    console.log = origLog;
    console.error = origErr;
    globalThis.fetch = origFetch;
    clearInstallationTokenCache();
    Object.assign(env, savedGitHubEnv);
    await prisma.gitHubWebhookDelivery.deleteMany({ where: { deliveryId: { in: createdDeliveryIds } } }).catch(() => {});
    await prisma.project.deleteMany({ where: { id: { in: createdProjectIds } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    await prisma.$disconnect();
    server.close();
  }
}

run().catch((err) => {
  console.error('E2E TEST FAILED:', err);
  process.exit(1);
});
