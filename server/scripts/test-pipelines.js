/**
 * Repeatable integration tests for Day 9 Stage 3: Pipeline CRUD & GitHub Workflow Verification.
 *
 * Uses an ephemeral RSA keypair, mocked GitHub API fetch, and uniquely tagged
 * temporary database records cleaned up in finally.
 *
 * Run:
 *   npm run test:pipelines --prefix server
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
          } catch { }
          resolve({ status: res.statusCode, text: data, json });
        });
      }
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function run() {
  const savedGitHubEnv = {
    githubAppId: env.githubAppId,
    githubAppSlug: env.githubAppSlug,
    githubAppPrivateKey: env.githubAppPrivateKey,
    githubWebhookSecret: env.githubWebhookSecret,
  };
  env.githubAppId = '888222';
  env.githubAppSlug = 'devopshub-pipeline-test';
  env.githubAppPrivateKey = privateKey;
  env.githubWebhookSecret = 'test-webhook-secret-placeholder';

  const server = app.listen(0);
  const tag = `pl_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const createdUserIds = [];
  const createdProjectIds = [];
  const origFetch = globalThis.fetch;

  const baseNum = BigInt(Date.now()) * 1000n;
  const extInstA = baseNum + 1n;
  const extInstB = baseNum + 2n;
  const extInstSusp = baseNum + 3n;
  const extInstRem = baseNum + 4n;
  const repoAId = baseNum + 10n;
  const repoBId = baseNum + 11n;
  const wf1Id = String(baseNum + 20n);
  const wf2Id = String(baseNum + 21n);
  const fakeToken = 'ghs_pipeline_secret_do_not_expose';

  globalThis.fetch = async (url) => {
    if (url.includes('/access_tokens')) {
      return {
        ok: true,
        status: 201,
        json: async () => ({
          token: fakeToken,
          expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        }),
      };
    }
    if (url.includes('/actions/workflows')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          total_count: 2,
          workflows: [
            { id: Number(wf1Id), name: 'CI Build', path: '.github/workflows/ci.yml' },
            { id: Number(wf2Id), name: 'Deploy Prod', path: '.github/workflows/deploy.yml' },
          ],
        }),
      };
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const createUser = async (label, role = 'USER') => {
      const u = await prisma.user.create({
        data: { name: `PL ${label}`, email: `${tag}_${label}@devopshub.test`, role },
        select: { id: true },
      });
      createdUserIds.push(u.id);
      return { id: u.id, token: signAccessToken({ sub: u.id }) };
    };

    const ownerA = await createUser('ownerA');
    const adminA = await createUser('adminA');
    const memberA = await createUser('memberA');
    const viewerA = await createUser('viewerA');
    const ownerB = await createUser('ownerB');
    const superAdmin = await createUser('superAdmin', 'SUPER_ADMIN');

    const instA = await prisma.gitHubInstallation.create({
      data: { userId: ownerA.id, installationId: extInstA, accountLogin: `${tag}-a`, accountType: 'Organization' },
    });
    const instB = await prisma.gitHubInstallation.create({
      data: { userId: ownerB.id, installationId: extInstB, accountLogin: `${tag}-b`, accountType: 'Organization' },
    });
    const instSusp = await prisma.gitHubInstallation.create({
      data: { userId: ownerA.id, installationId: extInstSusp, accountLogin: `${tag}-susp`, accountType: 'Organization', suspendedAt: new Date() },
    });
    const instRem = await prisma.gitHubInstallation.create({
      data: { userId: ownerA.id, installationId: extInstRem, accountLogin: `${tag}-rem`, accountType: 'Organization', removedAt: new Date() },
    });

    const projA = await prisma.project.create({
      data: {
        userId: ownerA.id,
        installationId: instA.id,
        name: 'Pipeline Project A',
        githubRepoId: repoAId,
        repoFullName: `${tag}/repo-a`,
      },
    });
    createdProjectIds.push(projA.id);
    await prisma.projectMember.createMany({
      data: [
        { projectId: projA.id, userId: ownerA.id, role: 'OWNER' },
        { projectId: projA.id, userId: adminA.id, role: 'ADMIN' },
        { projectId: projA.id, userId: memberA.id, role: 'MEMBER' },
        { projectId: projA.id, userId: viewerA.id, role: 'VIEWER' },
      ],
    });

    const projB = await prisma.project.create({
      data: {
        userId: ownerB.id,
        installationId: instB.id,
        name: 'Pipeline Project B',
        githubRepoId: repoBId,
        repoFullName: `${tag}/repo-b`,
      },
    });
    createdProjectIds.push(projB.id);
    await prisma.projectMember.create({
      data: { projectId: projB.id, userId: ownerB.id, role: 'OWNER' },
    });

    const projNoRepo = await prisma.project.create({
      data: { userId: ownerA.id, name: 'No Repo Project' },
    });
    createdProjectIds.push(projNoRepo.id);
    await prisma.projectMember.create({
      data: { projectId: projNoRepo.id, userId: ownerA.id, role: 'OWNER' },
    });

    // 1. Missing linked repository rejected (400)
    const noRepoRes = await request(server, {
      method: 'POST',
      path: `/api/projects/${projNoRepo.id}/pipelines`,
      token: ownerA.token,
      body: { name: 'CI', workflowPath: '.github/workflows/ci.yml' },
    });
    assert.strictEqual(noRepoRes.status, 400);
    console.log('PASS 1: Missing linked repository rejected (400)');

    // 2. Suspended / removed / other-user installation rejected
    const projSusp = await prisma.project.create({
      data: { userId: ownerA.id, installationId: instSusp.id, name: 'Susp', githubRepoId: baseNum + 91n, repoFullName: `${tag}/susp` },
    });
    createdProjectIds.push(projSusp.id);
    await prisma.projectMember.create({ data: { projectId: projSusp.id, userId: ownerA.id, role: 'OWNER' } });
    assert.strictEqual(
      (await request(server, {
        method: 'POST',
        path: `/api/projects/${projSusp.id}/pipelines`,
        token: ownerA.token,
        body: { name: 'CI', workflowPath: '.github/workflows/ci.yml' },
      })).status,
      409
    );

    const projRem = await prisma.project.create({
      data: { userId: ownerA.id, installationId: instRem.id, name: 'Rem', githubRepoId: baseNum + 92n, repoFullName: `${tag}/rem` },
    });
    createdProjectIds.push(projRem.id);
    await prisma.projectMember.create({ data: { projectId: projRem.id, userId: ownerA.id, role: 'OWNER' } });
    assert.strictEqual(
      (await request(server, {
        method: 'POST',
        path: `/api/projects/${projRem.id}/pipelines`,
        token: ownerA.token,
        body: { name: 'CI', workflowPath: '.github/workflows/ci.yml' },
      })).status,
      404
    );

    assert.strictEqual(
      (await request(server, {
        method: 'POST',
        path: `/api/projects/${projA.id}/pipelines`,
        token: adminA.token,
        body: { name: 'CI', workflowPath: '.github/workflows/ci.yml' },
      })).status,
      404
    );
    console.log('PASS 2: Suspended (409), removed (404), and other-user (404) installations rejected');

    // 3. Invalid workflow rejected (404)
    const badWf = await request(server, {
      method: 'POST',
      path: `/api/projects/${projA.id}/pipelines`,
      token: ownerA.token,
      body: { name: 'Missing', workflowPath: '.github/workflows/nope.yml' },
    });
    assert.strictEqual(badWf.status, 404);
    console.log('PASS 3: Invalid workflow rejected (404)');

    // 4. MEMBER & VIEWER cannot create (403)
    for (const tok of [memberA.token, viewerA.token]) {
      assert.strictEqual(
        (await request(server, {
          method: 'POST',
          path: `/api/projects/${projA.id}/pipelines`,
          token: tok,
          body: { name: 'CI', workflowPath: '.github/workflows/ci.yml' },
        })).status,
        403
      );
    }
    console.log('PASS 4: MEMBER and VIEWER blocked from creating pipelines (403)');

    // 5. Pipeline creation with verified workflow
    const createOk = await request(server, {
      method: 'POST',
      path: `/api/projects/${projA.id}/pipelines`,
      token: ownerA.token,
      body: { name: 'Primary CI', workflowPath: '.github/workflows/ci.yml', branch: 'main' },
    });
    assert.strictEqual(createOk.status, 201);
    assert.strictEqual(createOk.json.data.pipeline.githubWorkflowId, wf1Id);
    assert.strictEqual(createOk.json.data.pipeline.workflowPath, '.github/workflows/ci.yml');
    assert.strictEqual(createOk.json.data.pipeline.branch, 'main');
    assert.strictEqual(createOk.json.data.pipeline.isActive, true);
    assert.ok(!createOk.text.includes(fakeToken));
    const pipelineId = createOk.json.data.pipeline.id;
    console.log('PASS 5: Pipeline created with verified GitHub workflow metadata');

    // 6. VIEWER can list and view; non-member SUPER_ADMIN blocked (404)
    const listV = await request(server, { method: 'GET', path: `/api/projects/${projA.id}/pipelines`, token: viewerA.token });
    assert.strictEqual(listV.status, 200);
    assert.strictEqual(listV.json.data.pipelines.length, 1);

    const getV = await request(server, { method: 'GET', path: `/api/projects/${projA.id}/pipelines/${pipelineId}`, token: viewerA.token });
    assert.strictEqual(getV.status, 200);

    const saBypass = await request(server, { method: 'GET', path: `/api/projects/${projA.id}/pipelines`, token: superAdmin.token });
    assert.strictEqual(saBypass.status, 404);
    console.log('PASS 6: VIEWER can list/view; non-member SUPER_ADMIN blocked (404)');

    // 7. Cross-project pipeline IDOR returns 404
    const crossGet = await request(server, { method: 'GET', path: `/api/projects/${projB.id}/pipelines/${pipelineId}`, token: ownerB.token });
    assert.strictEqual(crossGet.status, 404);
    const crossPatch = await request(server, { method: 'PATCH', path: `/api/projects/${projB.id}/pipelines/${pipelineId}`, token: ownerB.token, body: { name: 'Hacked' } });
    assert.strictEqual(crossPatch.status, 404);
    console.log('PASS 7: Cross-project pipeline access returns 404');

    // 8. Pipeline update validation, immutable workflow fields rejected (400), MEMBER/VIEWER blocked (403)
    assert.strictEqual(
      (await request(server, { method: 'PATCH', path: `/api/projects/${projA.id}/pipelines/${pipelineId}`, token: memberA.token, body: { name: 'Nope' } })).status,
      403
    );
    assert.strictEqual(
      (await request(server, { method: 'PATCH', path: `/api/projects/${projA.id}/pipelines/${pipelineId}`, token: viewerA.token, body: { name: 'Nope' } })).status,
      403
    );
    assert.strictEqual(
      (await request(server, { method: 'PATCH', path: `/api/projects/${projA.id}/pipelines/${pipelineId}`, token: adminA.token, body: {} })).status,
      400
    );
    assert.strictEqual(
      (await request(server, {
        method: 'PATCH',
        path: `/api/projects/${projA.id}/pipelines/${pipelineId}`,
        token: adminA.token,
        body: { name: 'Attempt Spoof', githubWorkflowId: '999999', workflowPath: 'spoof.yml' },
      })).status,
      400
    );
    const updOk = await request(server, {
      method: 'PATCH',
      path: `/api/projects/${projA.id}/pipelines/${pipelineId}`,
      token: adminA.token,
      body: { name: 'Updated CI', branch: 'develop' },
    });
    assert.strictEqual(updOk.status, 200);
    assert.strictEqual(updOk.json.data.pipeline.name, 'Updated CI');
    assert.strictEqual(updOk.json.data.pipeline.branch, 'develop');
    assert.strictEqual(updOk.json.data.pipeline.githubWorkflowId, wf1Id);
    assert.strictEqual(updOk.json.data.pipeline.workflowPath, '.github/workflows/ci.yml');
    console.log('PASS 8: Pipeline update rejects immutable fields (400), blocks MEMBER/VIEWER (403), updates allowed fields');

    // 9. Soft deletion preserves execution history, role & cross-project DELETE checks, idempotent repeat
    assert.strictEqual(
      (await request(server, { method: 'DELETE', path: `/api/projects/${projA.id}/pipelines/${pipelineId}`, token: viewerA.token })).status,
      403
    );
    assert.strictEqual(
      (await request(server, { method: 'DELETE', path: `/api/projects/${projA.id}/pipelines/${pipelineId}`, token: memberA.token })).status,
      403
    );
    assert.strictEqual(
      (await request(server, { method: 'DELETE', path: `/api/projects/${projB.id}/pipelines/${pipelineId}`, token: ownerB.token })).status,
      404
    );

    const execRow = await prisma.pipelineExecution.create({
      data: { pipelineId, githubRunId: baseNum + 500n, status: 'SUCCESS' },
    });
    const del1 = await request(server, { method: 'DELETE', path: `/api/projects/${projA.id}/pipelines/${pipelineId}`, token: adminA.token });
    assert.strictEqual(del1.status, 200);
    assert.strictEqual(del1.json.data.pipeline.isActive, false);

    const del2 = await request(server, { method: 'DELETE', path: `/api/projects/${projA.id}/pipelines/${pipelineId}`, token: adminA.token });
    assert.strictEqual(del2.status, 200);
    assert.strictEqual(del2.json.data.pipeline.isActive, false);

    const execStillExists = await prisma.pipelineExecution.findUnique({ where: { id: execRow.id } });
    assert.ok(execStillExists, 'PipelineExecution history must be preserved after soft deactivation');
    console.log('PASS 9: Soft deletion preserves execution history, enforces RBAC/scoping, and is idempotent');

    // 10. Creation using githubWorkflowId, invalid ID (400), mismatched ID+path (404), duplicate workflow ID (409)
    const badWfIdRes = await request(server, {
      method: 'POST',
      path: `/api/projects/${projA.id}/pipelines`,
      token: ownerA.token,
      body: { name: 'Bad ID', githubWorkflowId: 'not-a-number' },
    });
    assert.strictEqual(badWfIdRes.status, 400);

    const mismatchWfRes = await request(server, {
      method: 'POST',
      path: `/api/projects/${projA.id}/pipelines`,
      token: ownerA.token,
      body: { name: 'Mismatch', githubWorkflowId: wf1Id, workflowPath: '.github/workflows/deploy.yml' },
    });
    assert.strictEqual(mismatchWfRes.status, 404);

    const createById = await request(server, {
      method: 'POST',
      path: `/api/projects/${projA.id}/pipelines`,
      token: ownerA.token,
      body: { name: 'Deploy By ID', githubWorkflowId: wf2Id },
    });
    assert.strictEqual(createById.status, 201);
    assert.strictEqual(createById.json.data.pipeline.githubWorkflowId, wf2Id);
    assert.strictEqual(createById.json.data.pipeline.workflowPath, '.github/workflows/deploy.yml');

    const dupWfRes = await request(server, {
      method: 'POST',
      path: `/api/projects/${projA.id}/pipelines`,
      token: ownerA.token,
      body: { name: 'Duplicate Deploy', githubWorkflowId: wf2Id },
    });
    assert.strictEqual(dupWfRes.status, 409);
    console.log('PASS 10: Workflow ID creation, invalid ID (400), mismatch (404), and duplicate (409) verified');

    // 11. GitHub 429 and 500 error mapping during workflow verification
    const prevFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      if (url.includes('/access_tokens')) {
        return {
          ok: true,
          status: 201,
          json: async () => ({
            token: fakeToken,
            expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          }),
        };
      }
      return { ok: false, status: 429, json: async () => ({}) };
    };
    const rlRes = await request(server, {
      method: 'POST',
      path: `/api/projects/${projA.id}/pipelines`,
      token: ownerA.token,
      body: { name: 'Rate Limited', workflowPath: '.github/workflows/ci.yml' },
    });
    assert.strictEqual(rlRes.status, 429);

    globalThis.fetch = async (url) => {
      if (url.includes('/access_tokens')) {
        return {
          ok: true,
          status: 201,
          json: async () => ({
            token: fakeToken,
            expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          }),
        };
      }
      return { ok: false, status: 500, json: async () => ({}) };
    };
    const srvRes = await request(server, {
      method: 'POST',
      path: `/api/projects/${projA.id}/pipelines`,
      token: ownerA.token,
      body: { name: 'Upstream 500', workflowPath: '.github/workflows/ci.yml' },
    });
    assert.strictEqual(srvRes.status, 502);
    globalThis.fetch = prevFetch;
    console.log('PASS 11: GitHub 429 and 500 errors mapped to 429 and 502');

    // 12. Multi-page workflow lookup
    const wfPage2Id = String(baseNum + 30n);
    globalThis.fetch = async (url) => {
      if (url.includes('/access_tokens')) {
        return {
          ok: true,
          status: 201,
          json: async () => ({
            token: fakeToken,
            expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          }),
        };
      }
      const page = Number(new URL(url).searchParams.get('page') || 1);
      if (page === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            total_count: 101,
            workflows: [{ id: Number(wf1Id), name: 'CI Build', path: '.github/workflows/ci.yml' }],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          total_count: 101,
          workflows: [{ id: Number(wfPage2Id), name: 'Page 2 WF', path: '.github/workflows/page2.yml' }],
        }),
      };
    };
    const page2Res = await request(server, {
      method: 'POST',
      path: `/api/projects/${projA.id}/pipelines`,
      token: ownerA.token,
      body: { name: 'Page 2 Pipeline', workflowPath: '.github/workflows/page2.yml' },
    });
    assert.strictEqual(page2Res.status, 201);
    assert.strictEqual(page2Res.json.data.pipeline.githubWorkflowId, wfPage2Id);
    globalThis.fetch = prevFetch;
    console.log('PASS 12: Multi-page GitHub workflow lookup verified');

    // 13. Installation suspended mid-flight (after workflow lookup, before locked insert) is rejected (409)
    const wfRaceId = String(baseNum + 40n);
    globalThis.fetch = async (url) => {
      if (url.includes('/access_tokens')) {
        return {
          ok: true,
          status: 201,
          json: async () => ({
            token: fakeToken,
            expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          }),
        };
      }
      // Simulate concurrent installation.suspend webhook committing while HTTP lookup is in flight
      await prisma.gitHubInstallation.update({
        where: { id: instA.id },
        data: { suspendedAt: new Date() },
      });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          total_count: 1,
          workflows: [{ id: Number(wfRaceId), name: 'Race WF', path: '.github/workflows/race.yml' }],
        }),
      };
    };
    const raceSuspRes = await request(server, {
      method: 'POST',
      path: `/api/projects/${projA.id}/pipelines`,
      token: ownerA.token,
      body: { name: 'Should Fail Suspended', workflowPath: '.github/workflows/race.yml' },
    });
    assert.strictEqual(raceSuspRes.status, 409);
    assert.strictEqual(
      await prisma.pipeline.findUnique({ where: { githubWorkflowId: BigInt(wfRaceId) } }),
      null,
      'Pipeline must not be inserted when installation becomes suspended before final check'
    );
    await prisma.gitHubInstallation.update({
      where: { id: instA.id },
      data: { suspendedAt: null },
    });
    globalThis.fetch = prevFetch;
    console.log('PASS 13: Mid-flight installation suspension blocked by locked transaction (409)');

    console.log('\nALL DAY 9 STAGE 3 PIPELINE TESTS PASSED!');
  } finally {
    globalThis.fetch = origFetch;
    clearInstallationTokenCache();
    Object.assign(env, savedGitHubEnv);
    await prisma.project.deleteMany({ where: { id: { in: createdProjectIds } } }).catch(() => { });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => { });
    await prisma.$disconnect();
    server.close();
  }
}

run().catch((err) => {
  console.error('PIPELINE TEST FAILED:', err);
  process.exit(1);
});

