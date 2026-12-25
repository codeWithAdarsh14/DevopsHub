/**
 * Repeatable integration tests for Day 7 Stage 4: GitHub Repository Integration.
 *
 * Uses an ephemeral RSA keypair, mocked GitHub API fetch, and uniquely tagged
 * temporary database records cleaned up in finally.
 *
 * Run:
 *   npm run test:github:repos --prefix server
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
const { signAccessToken } = require('../src/utils/jwt');
const { clearInstallationTokenCache } = require('../src/config/github');

function request(server, { method, path, token = null, body = null }) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const payload = body !== null ? JSON.stringify(body) : null;
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (payload !== null) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }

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
          resolve({ status: res.statusCode, headers: res.headers, text: data, json });
        });
      }
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

function makeGitHubFetchMock({ repos = [], totalCount = null, tokenValue = 'ghs_secret_do_not_expose', repoStatus = 200 }) {
  return async (url) => {
    if (url.includes('/access_tokens')) {
      return {
        ok: true,
        status: 201,
        json: async () => ({
          token: tokenValue,
          expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        }),
      };
    }

    if (url.includes('/installation/repositories')) {
      const parsed = new URL(url);
      const page = Number(parsed.searchParams.get('page') || 1);
      const perPage = Number(parsed.searchParams.get('per_page') || 30);

      if (repoStatus !== 200) {
        return { ok: false, status: repoStatus, json: async () => ({ message: 'err' }) };
      }

      const start = (page - 1) * perPage;
      const slice = repos.slice(start, start + perPage);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          total_count: totalCount !== null ? totalCount : repos.length,
          repositories: slice,
        }),
      };
    }

    throw new Error(`Unexpected mocked URL: ${url}`);
  };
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
  const tag = `gh_repo_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const createdUserIds = [];
  const createdProjectIds = [];
  const origFetch = globalThis.fetch;

  const baseId = BigInt(Date.now()) * 1000n;
  const activeInstId = String(810000000000n + BigInt(Date.now() % 1000000));
  const suspendedInstId = String(820000000000n + BigInt(Date.now() % 1000000));
  const removedInstId = String(830000000000n + BigInt(Date.now() % 1000000));

  const mockRepos = [
    {
      id: Number(baseId + 1n) % 2000000000,
      name: 'alpha-service',
      full_name: `${tag}/alpha-service`,
      private: true,
      html_url: `https://github.com/${tag}/alpha-service`,
      default_branch: 'main',
      owner: { login: tag },
    },
    {
      id: Number(baseId + 2n) % 2000000000,
      name: 'beta-web',
      full_name: `${tag}/beta-web`,
      private: false,
      html_url: `https://github.com/${tag}/beta-web`,
      default_branch: 'develop',
      owner: { login: tag },
    },
  ];
  const repo1Id = String(mockRepos[0].id);

  try {
    const createUser = async (label) => {
      const user = await prisma.user.create({
        data: { name: `Repo ${label}`, email: `${tag}_${label}@devopshub.test` },
        select: { id: true },
      });
      createdUserIds.push(user.id);
      return { id: user.id, token: signAccessToken({ sub: user.id }) };
    };

    const ownerA = await createUser('ownerA');
    const userB = await createUser('userB');
    const viewerA = await createUser('viewerA');

    // Create active, suspended, and removed installations for ownerA
    const activeInst = await prisma.gitHubInstallation.create({
      data: {
        userId: ownerA.id,
        installationId: BigInt(activeInstId),
        accountLogin: tag,
        accountType: 'Organization',
        repositorySelection: 'selected',
      },
    });
    await prisma.gitHubInstallation.create({
      data: {
        userId: ownerA.id,
        installationId: BigInt(suspendedInstId),
        accountLogin: `${tag}-susp`,
        accountType: 'Organization',
        suspendedAt: new Date(),
      },
    });
    await prisma.gitHubInstallation.create({
      data: {
        userId: ownerA.id,
        installationId: BigInt(removedInstId),
        accountLogin: `${tag}-rem`,
        accountType: 'Organization',
        removedAt: new Date(),
      },
    });

    // Create Project 1 (owned by ownerA, with viewerA as VIEWER) & Project 2 (owned by ownerA)
    const createProj = async (name, repoSeed) => {
      const res = await request(server, {
        method: 'POST',
        path: '/api/projects',
        token: ownerA.token,
        body: {
          name,
          repoFullName: `${tag}/init-${repoSeed}`,
          githubRepoId: String(baseId + BigInt(repoSeed)),
        },
      });
      assert.strictEqual(res.status, 201);
      createdProjectIds.push(res.json.data.project.id);
      return res.json.data.project;
    };

    const project1 = await createProj('Project One', 101);
    const project2 = await createProj('Project Two', 102);

    await request(server, {
      method: 'POST',
      path: `/api/projects/${project1.id}/members`,
      token: ownerA.token,
      body: { userId: viewerA.id, role: 'VIEWER' },
    });

    // 1. Installation ownership isolation
    globalThis.fetch = makeGitHubFetchMock({ repos: mockRepos });
    const otherUserList = await request(server, {
      method: 'GET',
      path: `/api/github/installations/${activeInstId}/repositories`,
      token: userB.token,
    });
    assert.strictEqual(otherUserList.status, 404);
    console.log('PASS 1: Installation repository listing isolated per user (404)');

    // 2. Suspended & removed installation rejection
    const suspRes = await request(server, {
      method: 'GET',
      path: `/api/github/installations/${suspendedInstId}/repositories`,
      token: ownerA.token,
    });
    assert.strictEqual(suspRes.status, 409);

    const remRes = await request(server, {
      method: 'GET',
      path: `/api/github/installations/${removedInstId}/repositories`,
      token: ownerA.token,
    });
    assert.strictEqual(remRes.status, 404);
    console.log('PASS 2: Suspended (409) and removed (404) installations rejected');

    // 3. Repository pagination & no access-token leakage
    const page1 = await request(server, {
      method: 'GET',
      path: `/api/github/installations/${activeInstId}/repositories?page=1&per_page=1`,
      token: ownerA.token,
    });
    assert.strictEqual(page1.status, 200);
    assert.strictEqual(page1.json.data.repositories.length, 1);
    assert.strictEqual(page1.json.data.repositories[0].id, repo1Id);
    assert.strictEqual(page1.json.data.pagination.hasNextPage, true);
    assert.ok(!page1.text.includes('ghs_secret_do_not_expose'));

    const page2 = await request(server, {
      method: 'GET',
      path: `/api/github/installations/${activeInstId}/repositories?page=2&per_page=1`,
      token: ownerA.token,
    });
    assert.strictEqual(page2.status, 200);
    assert.strictEqual(page2.json.data.repositories[0].name, 'beta-web');
    assert.strictEqual(page2.json.data.pagination.hasNextPage, false);
    console.log('PASS 3: Repository pagination works and never leaks access tokens');

    // 4. Invalid repository ID & unverified repository rejection
    const badRepoId = await request(server, {
      method: 'PUT',
      path: `/api/projects/${project1.id}/repository`,
      token: ownerA.token,
      body: { installationId: activeInstId, repositoryId: 'not-a-number' },
    });
    assert.strictEqual(badRepoId.status, 400);

    const missingRepo = await request(server, {
      method: 'PUT',
      path: `/api/projects/${project1.id}/repository`,
      token: ownerA.token,
      body: { installationId: activeInstId, repositoryId: '999999999' },
    });
    assert.strictEqual(missingRepo.status, 404);
    console.log('PASS 4: Invalid (400) and unverified (404) repository IDs rejected');

    // 5. Project role restriction (VIEWER cannot link or unlink)
    const viewerLink = await request(server, {
      method: 'PUT',
      path: `/api/projects/${project1.id}/repository`,
      token: viewerA.token,
      body: { installationId: activeInstId, repositoryId: repo1Id },
    });
    assert.strictEqual(viewerLink.status, 403);
    const viewerUnlink = await request(server, {
      method: 'DELETE',
      path: `/api/projects/${project1.id}/repository`,
      token: viewerA.token,
    });
    assert.strictEqual(viewerUnlink.status, 403);
    console.log('PASS 5: VIEWER blocked from linking and unlinking repositories (403)');

    // 6. Successful verified linking (ignores client-supplied metadata)
    const linkOk = await request(server, {
      method: 'PUT',
      path: `/api/projects/${project1.id}/repository`,
      token: ownerA.token,
      body: {
        installationId: activeInstId,
        repositoryId: repo1Id,
        repoFullName: 'evil/spoofed-repo',
        isPrivate: false,
      },
    });
    assert.strictEqual(linkOk.status, 200);
    assert.strictEqual(linkOk.json.data.project.githubRepoId, repo1Id);
    assert.strictEqual(linkOk.json.data.project.repoFullName, `${tag}/alpha-service`);
    assert.strictEqual(linkOk.json.data.project.isPrivate, true);
    assert.strictEqual(linkOk.json.data.project.userId, ownerA.id);
    assert.strictEqual(linkOk.json.data.project.installationId, activeInst.id);
    assert.ok(linkOk.json.data.project.syncedAt);
    console.log('PASS 6: Verified repository linked; spoofed client metadata ignored');

    // 7. Cross-project repository uniqueness (409)
    const dupRepo = await request(server, {
      method: 'PUT',
      path: `/api/projects/${project2.id}/repository`,
      token: ownerA.token,
      body: { installationId: activeInstId, repositoryId: repo1Id },
    });
    assert.strictEqual(dupRepo.status, 409);
    console.log('PASS 7: Cross-project duplicate repository link rejected (409)');

    // 8. Safe unlinking (clears repo fields without deleting project or installation)
    const unlinkRes = await request(server, {
      method: 'DELETE',
      path: `/api/projects/${project1.id}/repository`,
      token: ownerA.token,
    });
    assert.strictEqual(unlinkRes.status, 200);
    assert.strictEqual(unlinkRes.json.data.project.githubRepoId, null);
    assert.strictEqual(unlinkRes.json.data.project.repoFullName, null);
    assert.strictEqual(unlinkRes.json.data.project.installationId, null);
    const instStillExists = await prisma.gitHubInstallation.findUnique({ where: { id: activeInst.id } });
    assert.ok(instStillExists && instStillExists.removedAt === null);
    console.log('PASS 8: Repository unlinked safely; project & installation preserved');

    // 9. Concurrent duplicate linking across two projects -> [200, 409]
    const [conc1, conc2] = await Promise.all([
      request(server, {
        method: 'PUT',
        path: `/api/projects/${project1.id}/repository`,
        token: ownerA.token,
        body: { installationId: activeInstId, repositoryId: repo1Id },
      }),
      request(server, {
        method: 'PUT',
        path: `/api/projects/${project2.id}/repository`,
        token: ownerA.token,
        body: { installationId: activeInstId, repositoryId: repo1Id },
      }),
    ]);
    assert.deepStrictEqual([conc1.status, conc2.status].sort(), [200, 409]);
    console.log('PASS 9: Concurrent duplicate repository link -> [200, 409]');

    // 10. GitHub API errors & rate limits mapped safely
    globalThis.fetch = makeGitHubFetchMock({ repos: mockRepos, repoStatus: 429 });
    const rlRes = await request(server, {
      method: 'GET',
      path: `/api/github/installations/${activeInstId}/repositories`,
      token: ownerA.token,
    });
    assert.strictEqual(rlRes.status, 429);

    globalThis.fetch = makeGitHubFetchMock({ repos: mockRepos, repoStatus: 500 });
    const srvErr = await request(server, {
      method: 'GET',
      path: `/api/github/installations/${activeInstId}/repositories`,
      token: ownerA.token,
    });
    assert.strictEqual(srvErr.status, 502);
    console.log('PASS 10: GitHub API rate limit (429) and errors (502) mapped safely');

    // 11. Ownership transfer preserves repo metadata & does NOT grant new owner access to old installation
    const userBInstId = String(840000000000n + BigInt(Date.now() % 1000000));
    const userBInst = await prisma.gitHubInstallation.create({
      data: {
        userId: userB.id,
        installationId: BigInt(userBInstId),
        accountLogin: `${tag}-userb`,
        accountType: 'Organization',
      },
    });
    await request(server, {
      method: 'POST',
      path: `/api/projects/${project1.id}/members`,
      token: ownerA.token,
      body: { userId: userB.id, role: 'ADMIN' },
    });

    // Ensure project1 is linked to ownerA's repo1 before transfer
    globalThis.fetch = makeGitHubFetchMock({ repos: mockRepos });
    await request(server, { method: 'DELETE', path: `/api/projects/${project1.id}/repository`, token: ownerA.token });
    await request(server, { method: 'DELETE', path: `/api/projects/${project2.id}/repository`, token: ownerA.token });
    const preLink = await request(server, {
      method: 'PUT',
      path: `/api/projects/${project1.id}/repository`,
      token: ownerA.token,
      body: { installationId: activeInstId, repositoryId: repo1Id },
    });
    assert.strictEqual(preLink.status, 200);

    const xfer = await request(server, {
      method: 'POST',
      path: `/api/projects/${project1.id}/transfer-ownership`,
      token: ownerA.token,
      body: { newOwnerUserId: userB.id },
    });
    assert.strictEqual(xfer.status, 200);
    assert.strictEqual(xfer.json.data.project.userId, userB.id);

    // Previous owner's installation ownership is unchanged
    const oldInstAfter = await prisma.gitHubInstallation.findUnique({ where: { id: activeInst.id } });
    assert.strictEqual(oldInstAfter.userId, ownerA.id);

    // Project metadata preserved
    const projAfter = await prisma.project.findUnique({ where: { id: project1.id } });
    assert.strictEqual(String(projAfter.githubRepoId), repo1Id);
    assert.strictEqual(projAfter.installationId, activeInst.id);

    // New owner CANNOT list repos or link using previous owner's installation
    const newOwnerListOldInst = await request(server, {
      method: 'GET',
      path: `/api/github/installations/${activeInstId}/repositories`,
      token: userB.token,
    });
    assert.strictEqual(newOwnerListOldInst.status, 404);
    const newOwnerLinkOldInst = await request(server, {
      method: 'PUT',
      path: `/api/projects/${project1.id}/repository`,
      token: userB.token,
      body: { installationId: activeInstId, repositoryId: repo1Id },
    });
    assert.strictEqual(newOwnerLinkOldInst.status, 404);
    console.log('PASS 11: Ownership transfer preserves repo metadata & blocks new owner from old installation (404)');

    // 12. New owner can safely unlink previous repo and link from their own installation
    const userBUnlink = await request(server, {
      method: 'DELETE',
      path: `/api/projects/${project1.id}/repository`,
      token: userB.token,
    });
    assert.strictEqual(userBUnlink.status, 200);
    assert.strictEqual(userBUnlink.json.data.project.installationId, null);

    const userBLinkOwn = await request(server, {
      method: 'PUT',
      path: `/api/projects/${project1.id}/repository`,
      token: userB.token,
      body: { installationId: userBInstId, repositoryId: String(mockRepos[1].id) },
    });
    assert.strictEqual(userBLinkOwn.status, 200);
    assert.strictEqual(userBLinkOwn.json.data.project.installationId, userBInst.id);
    assert.strictEqual(userBLinkOwn.json.data.project.userId, userB.id);
    console.log('PASS 12: New owner safely unlinked old repo and linked from own installation');

    // 13. Concurrent transferOwnership + linkProjectRepository preserves consistent state
    const [concXfer, concLink] = await Promise.all([
      request(server, {
        method: 'POST',
        path: `/api/projects/${project1.id}/transfer-ownership`,
        token: userB.token,
        body: { newOwnerUserId: ownerA.id },
      }),
      request(server, {
        method: 'PUT',
        path: `/api/projects/${project1.id}/repository`,
        token: userB.token,
        body: { installationId: userBInstId, repositoryId: String(mockRepos[1].id) },
      }),
    ]);
    assert.strictEqual(concXfer.status, 200);
    assert.strictEqual(concLink.status, 200);
    const finalProj = await prisma.project.findUnique({ where: { id: project1.id } });
    assert.strictEqual(finalProj.userId, ownerA.id);
    assert.strictEqual(finalProj.installationId, userBInst.id);
    console.log('PASS 13: Concurrent transferOwnership & linkProjectRepository stayed consistent');

    console.log('\nALL DAY 7 STAGE 4 GITHUB REPOSITORY TESTS PASSED!');
  } finally {
    globalThis.fetch = origFetch;
    clearInstallationTokenCache();
    Object.assign(env, savedGitHubEnv);
    await prisma.project.deleteMany({ where: { id: { in: createdProjectIds } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    await prisma.$disconnect();
    server.close();
  }
}

run().catch((err) => {
  console.error('GITHUB REPOS TEST FAILED:', err);
  process.exit(1);
});
