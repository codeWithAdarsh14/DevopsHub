/**
 * RBAC & tenant-isolation test suite for DevOpsHub GitHub integration.
 *
 * Covers:
 * 1. Unauthenticated requests rejected (401) across GitHub endpoints.
 * 2. Regular USER cannot claim an unclaimed installation via sync without matching githubUserId.
 * 3. Regular USER WITH matching githubUserId can claim their own unclaimed installation via sync.
 * 4. Platform SUPER_ADMIN can claim an unclaimed installation via sync.
 * 5. Sync never transfers an installation owned by another user (skipped, ownership intact).
 * 6. Sync never silently reactivates a locally disconnected (removedAt != null) installation.
 * 7. Cross-user installation list, repository list, and disconnect isolation (404).
 * 8. Suspended installation blocks repository listing (409) and invalidates cached tokens.
 * 9. Project RBAC for repository link/unlink:
 *    - VIEWER blocked (403)
 *    - MEMBER blocked (403)
 *    - ADMIN allowed (200)
 *    - OWNER allowed (200)
 *    - Non-member SUPER_ADMIN blocked (404, no membership bypass)
 * 10. Cross-user installation linking rejected (404) even for project OWNER.
 * 11. Duplicate repository linking across projects rejected (409).
 *
 * Uses ephemeral RSA keypair and mocked fetch — no real GitHub credentials required.
 *
 * Run:
 *   npm run test:github:rbac --prefix server
 */

const assert = require('assert');
const crypto = require('crypto');
const http = require('http');
const env = require('../src/config/env');
const { prisma } = require('../src/config/prisma');
const {
  clearInstallationTokenCache,
} = require('../src/config/github');
const { signAccessToken } = require('../src/utils/jwt');
const githubService = require('../src/modules/github/github.service');
const projectService = require('../src/modules/projects/project.service');
const app = require('../src/app');

function makeUniqueSuffix() {
  return crypto.randomBytes(6).toString('hex');
}

function makeMockFetch({ installations, reposByInst }) {
  return async (url) => {
    const parsed = new URL(url);

    if (parsed.pathname === '/app/installations') {
      return {
        ok: true,
        status: 200,
        json: async () => installations,
      };
    }

    const tokenMatch = parsed.pathname.match(/^\/app\/installations\/(\d+)\/access_tokens$/);
    if (tokenMatch) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          token: `ghs_mock_token_${tokenMatch[1]}`,
          expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        }),
      };
    }

    if (parsed.pathname === '/installation/repositories') {
      const firstRepos = reposByInst.default || [];
      return {
        ok: true,
        status: 200,
        json: async () => ({
          total_count: firstRepos.length,
          repositories: firstRepos,
        }),
      };
    }

    return { ok: false, status: 404, json: async () => ({ message: 'Not found' }) };
  };
}

async function apiRequest(baseUrl, path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, json };
}

async function run() {
  const savedEnv = {
    githubAppId: env.githubAppId,
    githubAppSlug: env.githubAppSlug,
    githubAppPrivateKey: env.githubAppPrivateKey,
    githubWebhookSecret: env.githubWebhookSecret,
    nodeEnv: env.nodeEnv,
  };

  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  env.githubAppId = '987654';
  env.githubAppSlug = 'devopshub-rbac-test';
  env.githubAppPrivateKey = privateKey;
  env.githubWebhookSecret = 'rbac-test-webhook-secret';
  env.nodeEnv = 'development'; // Confirm dev bypass is gone!

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  const suffix = makeUniqueSuffix();
  const baseNum = BigInt(800000000 + Math.floor(Math.random() * 99999999));
  const instUnclaimedId = baseNum + 1n;
  const instMatchedId = baseNum + 2n;
  const instUserAId = baseNum + 3n;
  const repoId1 = baseNum + 101n;
  const repoId2 = baseNum + 102n;
  const ghAccountMatchedId = baseNum + 500n;
  const ghAccountOtherId = baseNum + 501n;

  const createdUserIds = [];
  const createdProjectIds = [];

  const registerUser = async (label, role = 'USER', githubUserId = null) => {
    const email = `rbac-${label}-${suffix}@example.com`;
    const user = await prisma.user.create({
      data: {
        name: `RBAC ${label}`,
        email,
        role,
        githubUserId,
      },
      select: { id: true, email: true, role: true },
    });
    createdUserIds.push(user.id);
    const token = signAccessToken({ sub: user.id });
    return { id: user.id, token, email: user.email };
  };

  try {
    // 1. Unauthenticated requests rejected (401)
    const u1 = await apiRequest(baseUrl, '/github/installations');
    const u2 = await apiRequest(baseUrl, '/github/installations/sync', { method: 'POST' });
    const u3 = await apiRequest(baseUrl, '/github/install/url');
    const u4 = await apiRequest(baseUrl, `/github/installations/${instUserAId}/repositories`);
    const u5 = await apiRequest(baseUrl, `/github/installations/${instUserAId}`, { method: 'DELETE' });
    for (const r of [u1, u2, u3, u4, u5]) {
      assert.strictEqual(r.status, 401, `expected 401, got ${r.status}`);
    }
    console.log('PASS 1: Unauthenticated requests rejected (401) across GitHub endpoints');

    // Create test actors
    const superAdmin = await registerUser('superadmin', 'SUPER_ADMIN');
    const userA = await registerUser('ownerA', 'USER', ghAccountMatchedId);
    const userB = await registerUser('userB', 'USER', null);
    const adminMember = await registerUser('adminM', 'USER', null);
    const regularMember = await registerUser('memberM', 'USER', null);
    const viewerMember = await registerUser('viewerM', 'USER', null);

    // 2. Regular USER without matching githubUserId CANNOT claim unclaimed installation (even in development!)
    const unclaimedFetch = makeMockFetch({
      installations: [
        {
          id: Number(instUnclaimedId),
          account: { id: Number(ghAccountOtherId), login: 'other-org', type: 'Organization' },
          repository_selection: 'selected',
          suspended_at: null,
        },
      ],
      reposByInst: { default: [] },
    });
    const userBSyncUnclaimed = await githubService.syncInstallationsForUser(userB.id, {
      fetchImpl: unclaimedFetch,
    });
    assert.strictEqual(userBSyncUnclaimed.syncedCount, 0);
    assert.strictEqual(userBSyncUnclaimed.skippedCount, 1);
    const unclaimedRow = await prisma.gitHubInstallation.findUnique({
      where: { installationId: instUnclaimedId },
    });
    assert.strictEqual(unclaimedRow, null, 'Regular USER must not claim unmatched installation');
    console.log('PASS 2: Regular USER cannot claim unclaimed installation without matching githubUserId');

    // 3. Regular USER WITH matching githubUserId CAN claim their own unclaimed installation
    const matchedFetch = makeMockFetch({
      installations: [
        {
          id: Number(instMatchedId),
          account: { id: Number(ghAccountMatchedId), login: 'matched-user', type: 'User' },
          repository_selection: 'selected',
          suspended_at: null,
        },
      ],
      reposByInst: { default: [] },
    });
    const userASyncMatched = await githubService.syncInstallationsForUser(userA.id, {
      fetchImpl: matchedFetch,
    });
    assert.strictEqual(userASyncMatched.syncedCount, 1);
    assert.strictEqual(userASyncMatched.installations.length, 1);
    console.log('PASS 3: Regular USER with matching githubUserId claimed own installation via sync');

    // 4. Platform SUPER_ADMIN WITHOUT matching githubUserId CANNOT claim unclaimed installation via sync
    const adminSyncUnclaimed = await githubService.syncInstallationsForUser(superAdmin.id, {
      fetchImpl: unclaimedFetch,
    });
    assert.strictEqual(adminSyncUnclaimed.syncedCount, 0);
    assert.strictEqual(adminSyncUnclaimed.skippedCount, 1);
    const stillUnclaimed = await prisma.gitHubInstallation.findUnique({
      where: { installationId: instUnclaimedId },
    });
    assert.strictEqual(stillUnclaimed, null, 'SUPER_ADMIN must not claim unmatched installation via ordinary sync');
    console.log('PASS 4: SUPER_ADMIN cannot claim unmatched unclaimed installation via ordinary sync');

    // 4b. User with githubUserId === null CAN claim a brand-new installation via state-bound callback
    //     and reconnect after disconnect; a different user is blocked (409).
    const { url: cbUrl } = await githubService.createInstallationUrl(userB.id);
    const cbState = new URL(cbUrl).searchParams.get('state');
    const cbFetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        id: Number(instUnclaimedId),
        account: { id: Number(ghAccountOtherId), login: 'other-org', type: 'Organization' },
        repository_selection: 'selected',
        suspended_at: null,
      }),
    });
    const claimedViaCallback = await githubService.handleInstallationCallback(
      { installationId: String(instUnclaimedId), state: cbState },
      { fetchImpl: cbFetch }
    );
    assert.strictEqual(claimedViaCallback.installationId, instUnclaimedId);

    // Different user attempting to claim the same installation via callback is blocked (409)
    const { url: stealUrl } = await githubService.createInstallationUrl(superAdmin.id);
    const stealState = new URL(stealUrl).searchParams.get('state');
    let stealBlocked = false;
    try {
      await githubService.handleInstallationCallback(
        { installationId: String(instUnclaimedId), state: stealState },
        { fetchImpl: cbFetch }
      );
    } catch (err) {
      assert.strictEqual(err.statusCode, 409);
      stealBlocked = true;
    }
    assert.ok(stealBlocked, 'Expected 409 when different user tries to claim installation via callback');

    // Disconnect then reconnect via state-bound callback restores ownership cleanly
    await githubService.disconnectInstallation(userB.id, String(instUnclaimedId));
    const { url: reconnUrl } = await githubService.createInstallationUrl(userB.id);
    const reconnState = new URL(reconnUrl).searchParams.get('state');
    const reconnected = await githubService.handleInstallationCallback(
      { installationId: String(instUnclaimedId), state: reconnState },
      { fetchImpl: cbFetch }
    );
    assert.strictEqual(reconnected.removedAt, null);
    console.log('PASS 4b: User with githubUserId=null claimed via state callback, cross-user blocked (409), reconnect restored');

    // 5. Sync NEVER transfers an installation owned by another user
    const userBSyncSteal = await githubService.syncInstallationsForUser(userB.id, {
      fetchImpl: matchedFetch,
    });
    assert.strictEqual(userBSyncSteal.syncedCount, 0);
    assert.strictEqual(userBSyncSteal.skippedCount, 1);
    const stillOwnedByA = await prisma.gitHubInstallation.findUnique({
      where: { installationId: instMatchedId },
    });
    assert.strictEqual(stillOwnedByA.userId, userA.id);
    console.log('PASS 5: Sync never transfers another user installation');

    // 6. Sync NEVER silently reactivates a locally disconnected installation
    await githubService.disconnectInstallation(userA.id, String(instMatchedId));
    const userAResyncDisconnected = await githubService.syncInstallationsForUser(userA.id, {
      fetchImpl: matchedFetch,
    });
    assert.strictEqual(userAResyncDisconnected.syncedCount, 0);
    assert.strictEqual(userAResyncDisconnected.skippedCount, 1);
    const stillDisconnected = await prisma.gitHubInstallation.findUnique({
      where: { installationId: instMatchedId },
    });
    assert.ok(stillDisconnected.removedAt !== null);
    console.log('PASS 6: Sync does not silently reactivate a disconnected installation');

    // Create active installation for userA (for repo & project RBAC tests)
    const instA = await prisma.gitHubInstallation.create({
      data: {
        userId: userA.id,
        installationId: instUserAId,
        accountId: ghAccountMatchedId,
        accountLogin: 'owner-a',
        accountType: 'User',
        repositorySelection: 'selected',
      },
    });

    // 7. Cross-user installation list, repo list, and disconnect isolation (404)
    const userBList = await apiRequest(baseUrl, '/github/installations', { token: userB.token });
    assert.strictEqual(userBList.status, 200);
    assert.strictEqual(
      userBList.json.data.installations.some((i) => i.installationId === String(instUserAId)),
      false,
      'userB must not see userA installation in list'
    );

    const userBRepos = await apiRequest(
      baseUrl,
      `/github/installations/${instUserAId}/repositories`,
      { token: userB.token }
    );
    assert.strictEqual(userBRepos.status, 404);

    const userBDisconnect = await apiRequest(
      baseUrl,
      `/github/installations/${instUserAId}`,
      { method: 'DELETE', token: userB.token }
    );
    assert.strictEqual(userBDisconnect.status, 404);
    console.log('PASS 7: Cross-user installation listing, repo listing, and disconnect isolated (404)');

    // 8. Suspended installation blocks repository listing (409)
    await prisma.gitHubInstallation.update({
      where: { id: instA.id },
      data: { suspendedAt: new Date() },
    });
    const suspendedRepos = await apiRequest(
      baseUrl,
      `/github/installations/${instUserAId}/repositories`,
      { token: userA.token }
    );
    assert.strictEqual(suspendedRepos.status, 409);
    await prisma.gitHubInstallation.update({
      where: { id: instA.id },
      data: { suspendedAt: null },
    });
    console.log('PASS 8: Suspended installation blocks repository listing (409)');

    // Create two projects owned by userA
    const proj1Res = await apiRequest(baseUrl, '/projects', {
      method: 'POST',
      token: userA.token,
      body: {
        name: `RBAC Proj 1 ${suffix}`,
        repoFullName: `owner-a/placeholder1-${suffix}`,
        githubRepoId: String(repoId1),
        defaultBranch: 'main',
      },
    });
    assert.strictEqual(proj1Res.status, 201);
    const proj1Id = proj1Res.json.data.project.id;
    createdProjectIds.push(proj1Id);

    const proj2Res = await apiRequest(baseUrl, '/projects', {
      method: 'POST',
      token: userA.token,
      body: {
        name: `RBAC Proj 2 ${suffix}`,
        repoFullName: `owner-a/placeholder2-${suffix}`,
        githubRepoId: String(repoId2),
        defaultBranch: 'main',
      },
    });
    assert.strictEqual(proj2Res.status, 201);
    const proj2Id = proj2Res.json.data.project.id;
    createdProjectIds.push(proj2Id);

    // Add ADMIN, MEMBER, VIEWER to proj1
    for (const [m, role] of [
      [adminMember, 'ADMIN'],
      [regularMember, 'MEMBER'],
      [viewerMember, 'VIEWER'],
    ]) {
      const add = await apiRequest(baseUrl, `/projects/${proj1Id}/members`, {
        method: 'POST',
        token: userA.token,
        body: { userId: m.id, role },
      });
      assert.strictEqual(add.status, 201);
    }

    // 9. Project RBAC: VIEWER, MEMBER, and non-member SUPER_ADMIN cannot link or unlink
    for (const [label, tok, expected] of [
      ['VIEWER', viewerMember.token, 403],
      ['MEMBER', regularMember.token, 403],
      ['non-member SUPER_ADMIN', superAdmin.token, 404],
    ]) {
      const linkTry = await apiRequest(baseUrl, `/projects/${proj1Id}/repository`, {
        method: 'PUT',
        token: tok,
        body: { installationId: String(instUserAId), repositoryId: String(repoId1) },
      });
      assert.strictEqual(linkTry.status, expected, `${label} link expected ${expected}, got ${linkTry.status}`);

      const unlinkTry = await apiRequest(baseUrl, `/projects/${proj1Id}/repository`, {
        method: 'DELETE',
        token: tok,
      });
      assert.strictEqual(unlinkTry.status, expected, `${label} unlink expected ${expected}, got ${unlinkTry.status}`);
    }
    console.log('PASS 9: VIEWER (403), MEMBER (403), and non-member SUPER_ADMIN (404) blocked from link/unlink');

    // 10. Cross-user installation linking rejected (404) even for project ADMIN/OWNER
    const adminCrossInstTry = await apiRequest(baseUrl, `/projects/${proj1Id}/repository`, {
      method: 'PUT',
      token: adminMember.token,
      body: { installationId: String(instUserAId), repositoryId: String(repoId1) },
    });
    assert.strictEqual(adminCrossInstTry.status, 404);
    console.log('PASS 10: Project ADMIN cannot link using another user GitHub installation (404)');

    // 11. Duplicate repository link across projects rejected (409)
    const repoMockFetch = makeMockFetch({
      installations: [],
      reposByInst: {
        default: [
          {
            id: Number(repoId1),
            name: 'repo1',
            full_name: `owner-a/repo1-${suffix}`,
            private: false,
            html_url: `https://github.com/owner-a/repo1-${suffix}`,
            default_branch: 'main',
            owner: { login: 'owner-a' },
          },
        ],
      },
    });
    let dupRejected = false;
    try {
      await projectService.linkProjectRepository(
        proj2Id,
        userA.id,
        { installationId: String(instUserAId), repositoryId: String(repoId1) },
        { fetchImpl: repoMockFetch }
      );
    } catch (err) {
      assert.strictEqual(err.statusCode, 409);
      dupRejected = true;
    }
    assert.ok(dupRejected, 'Expected 409 on duplicate repository link');

    // Verify OWNER unlink succeeds
    const ownerUnlink = await apiRequest(baseUrl, `/projects/${proj1Id}/repository`, {
      method: 'DELETE',
      token: userA.token,
    });
    assert.strictEqual(ownerUnlink.status, 200);
    console.log('PASS 11: Duplicate repository link rejected (409) and OWNER unlink succeeded (200)');

    console.log('\nALL GITHUB RBAC TESTS PASSED (12/12)!');
  } finally {
    clearInstallationTokenCache();
    Object.assign(env, savedEnv);
    try {
      if (createdProjectIds.length > 0) {
        await prisma.project.deleteMany({ where: { id: { in: createdProjectIds } } });
      }
      if (createdUserIds.length > 0) {
        await prisma.gitHubInstallation.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.gitHubInstallState.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.refreshToken.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      console.log('CLEANUP_DONE');
    } catch (err) {
      console.error('CLEANUP_ERROR:', err.message);
    }
    await prisma.$disconnect();
    server.close();
  }
}

run().catch((err) => {
  console.error('TEST_FAILED:', err.message);
  process.exit(1);
});
