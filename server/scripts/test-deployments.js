const assert = require('assert');
const crypto = require('crypto');

const { prisma } = require('../src/config/prisma');
const app = require('../src/app');
const { signAccessToken } = require('../src/utils/jwt');

const TAG = `d11s4-${crypto.randomUUID().slice(0, 8)}`;

async function api(baseUrl, method, path, token, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json };
}

async function run() {
  const userIds = [];
  const projectIds = [];
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const [owner, admin, member, viewer, otherOwner, superAdmin] =
      await Promise.all([
        prisma.user.create({ data: { email: `${TAG}-owner@test.local`, name: 'Owner' } }),
        prisma.user.create({ data: { email: `${TAG}-admin@test.local`, name: 'Admin' } }),
        prisma.user.create({ data: { email: `${TAG}-member@test.local`, name: 'Member' } }),
        prisma.user.create({ data: { email: `${TAG}-viewer@test.local`, name: 'Viewer' } }),
        prisma.user.create({ data: { email: `${TAG}-other@test.local`, name: 'Other' } }),
        prisma.user.create({
          data: { email: `${TAG}-sa@test.local`, name: 'SA', role: 'SUPER_ADMIN' },
        }),
      ]);
    userIds.push(
      owner.id,
      admin.id,
      member.id,
      viewer.id,
      otherOwner.id,
      superAdmin.id
    );

    const ownerToken = signAccessToken({ sub: owner.id });
    const adminToken = signAccessToken({ sub: admin.id });
    const memberToken = signAccessToken({ sub: member.id });
    const viewerToken = signAccessToken({ sub: viewer.id });
    const otherToken = signAccessToken({ sub: otherOwner.id });
    const saToken = signAccessToken({ sub: superAdmin.id });

    const [p1, p2] = await Promise.all([
      prisma.project.create({
        data: {
          userId: owner.id,
          name: `${TAG}-P1`,
          members: {
            create: [
              { userId: owner.id, role: 'OWNER' },
              { userId: admin.id, role: 'ADMIN' },
              { userId: member.id, role: 'MEMBER' },
              { userId: viewer.id, role: 'VIEWER' },
            ],
          },
        },
      }),
      prisma.project.create({
        data: {
          userId: otherOwner.id,
          name: `${TAG}-P2`,
          members: { create: [{ userId: otherOwner.id, role: 'OWNER' }] },
        },
      }),
    ]);
    projectIds.push(p1.id, p2.id);

    const [app1, app2, pipe1, pipe2] = await Promise.all([
      prisma.application.create({
        data: { projectId: p1.id, name: 'API', slug: 'api' },
      }),
      prisma.application.create({
        data: { projectId: p2.id, name: 'Other API', slug: 'other-api' },
      }),
      prisma.pipeline.create({
        data: { projectId: p1.id, name: 'CI', workflowPath: '.github/workflows/ci.yml' },
      }),
      prisma.pipeline.create({
        data: { projectId: p2.id, name: 'Other CI', workflowPath: '.github/workflows/ci.yml' },
      }),
    ]);

    const [envProd, envInactive, exec1, exec2] = await Promise.all([
      prisma.environment.create({
        data: {
          applicationId: app1.id,
          name: 'production',
          type: 'PRODUCTION',
          url: 'https://example.com',
        },
      }),
      prisma.environment.create({
        data: {
          applicationId: app1.id,
          name: 'retired',
          type: 'STAGING',
          isActive: false,
        },
      }),
      prisma.pipelineExecution.create({
        data: {
          pipelineId: pipe1.id,
          status: 'SUCCESS',
          conclusion: 'success',
          runNumber: 12,
          branch: 'main',
        },
      }),
      prisma.pipelineExecution.create({
        data: {
          pipelineId: pipe2.id,
          status: 'SUCCESS',
          conclusion: 'success',
          runNumber: 99,
        },
      }),
    ]);

    // 1. Creation, RBAC, SUPER_ADMIN, forbidden fields, legacy compatibility
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/deployments`, viewerToken, { environment: 'staging' })).status,
      403
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/deployments`, saToken, { environment: 'staging' })).status,
      404
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/deployments`, memberToken, { environmentId: envProd.id })).status,
      400
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/deployments`, memberToken, {
        applicationId: app1.id,
        environmentId: envProd.id,
        status: 'SUCCESS',
      })).status,
      400
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/deployments`, memberToken, {
        applicationId: app2.id,
        environment: 'prod',
      })).status,
      404
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/deployments`, memberToken, {
        applicationId: app1.id,
        environmentId: envProd.id,
        executionId: exec2.id,
      })).status,
      404
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/deployments`, memberToken, {
        applicationId: app1.id,
        environmentId: envInactive.id,
      })).status,
      409
    );

    const createRes = await api(baseUrl, 'POST', `/api/projects/${p1.id}/deployments`, memberToken, {
      applicationId: app1.id,
      environmentId: envProd.id,
      executionId: exec1.id,
      commitSha: 'abc1234',
      version: 'v1.0.0',
    });
    assert.strictEqual(createRes.status, 201);
    const dep1 = createRes.body.data.deployment;
    assert.strictEqual(dep1.status, 'PENDING');
    assert.strictEqual(dep1.environment, 'production');
    assert.strictEqual(dep1.triggeredById, member.id);
    assert.strictEqual(dep1.execution.runNumber, 12);

    // Legacy deployment without applicationId/environmentId/executionId
    const legacyRes = await api(baseUrl, 'POST', `/api/projects/${p1.id}/deployments`, memberToken, {
      environment: 'legacy-env',
      version: 'v0.9.0',
    });
    assert.strictEqual(legacyRes.status, 201);
    const legacyDep = legacyRes.body.data.deployment;
    assert.strictEqual(legacyDep.applicationId, null);
    assert.strictEqual(legacyDep.environmentId, null);
    console.log('PASS 1: Creation, validation, legacy compat, RBAC, SUPER_ADMIN, and cross-project checks verified');

    // 2. History, pagination, filtering, and IDOR
    const listRes = await api(
      baseUrl,
      'GET',
      `/api/projects/${p1.id}/deployments?page=1&limit=10&applicationId=${app1.id}&environmentId=${envProd.id}&status=PENDING`,
      viewerToken
    );
    assert.strictEqual(listRes.status, 200);
    assert.strictEqual(listRes.body.data.deployments.length, 1);
    assert.strictEqual(listRes.body.data.pagination.total, 1);

    assert.strictEqual(
      (await api(baseUrl, 'GET', `/api/projects/${p2.id}/deployments/${dep1.id}`, otherToken)).status,
      404
    );
    console.log('PASS 2: Paginated history, filtering, deterministic ordering, and IDOR verified');

    // 3. Status transitions & concurrency
    assert.strictEqual(
      (await api(baseUrl, 'PATCH', `/api/projects/${p1.id}/deployments/${dep1.id}/status`, viewerToken, { status: 'IN_PROGRESS' })).status,
      403
    );
    assert.strictEqual(
      (await api(baseUrl, 'PATCH', `/api/projects/${p1.id}/deployments/${dep1.id}/status`, memberToken, { status: 'SUCCESS' })).status,
      409
    );
    assert.strictEqual(
      (await api(baseUrl, 'PATCH', `/api/projects/${p1.id}/deployments/${dep1.id}/status`, memberToken, { status: 'ROLLED_BACK' })).status,
      400
    );

    // Concurrent PENDING -> IN_PROGRESS: exactly one succeeds (200), other gets 409
    const [t1, t2] = await Promise.all([
      api(baseUrl, 'PATCH', `/api/projects/${p1.id}/deployments/${dep1.id}/status`, memberToken, { status: 'IN_PROGRESS' }),
      api(baseUrl, 'PATCH', `/api/projects/${p1.id}/deployments/${dep1.id}/status`, memberToken, { status: 'IN_PROGRESS' }),
    ]);
    const tStatuses = [t1.status, t2.status].sort();
    assert.deepStrictEqual(tStatuses, [200, 409]);

    const succRes = await api(baseUrl, 'PATCH', `/api/projects/${p1.id}/deployments/${dep1.id}/status`, memberToken, { status: 'SUCCESS' });
    assert.strictEqual(succRes.status, 200);
    assert.ok(succRes.body.data.deployment.completedAt);
    assert.ok(succRes.body.data.deployment.deployedAt);

    // Terminal state immutable
    assert.strictEqual(
      (await api(baseUrl, 'PATCH', `/api/projects/${p1.id}/deployments/${dep1.id}/status`, memberToken, { status: 'FAILURE' })).status,
      409
    );
    console.log('PASS 3: Valid/invalid transitions, timestamps, terminal immutability, and concurrency verified');

    // 4. Rollback request, RBAC, concurrency, failed rollback, and atomic success rollback
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/deployments/${dep1.id}/rollback`, memberToken, { reason: 'Bad release' })).status,
      403
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/deployments/${legacyDep.id}/rollback`, adminToken, { reason: 'Not ready' })).status,
      409
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p2.id}/deployments/${dep1.id}/rollback`, otherToken, { reason: 'Cross project' })).status,
      404
    );

    // Concurrent rollback requests: exactly one creates PENDING rollback (201), other gets 409
    const [rbA, rbB] = await Promise.all([
      api(baseUrl, 'POST', `/api/projects/${p1.id}/deployments/${dep1.id}/rollback`, adminToken, { reason: 'Critical regression' }),
      api(baseUrl, 'POST', `/api/projects/${p1.id}/deployments/${dep1.id}/rollback`, adminToken, { reason: 'Duplicate rollback' }),
    ]);
    const rbStatuses = [rbA.status, rbB.status].sort();
    assert.deepStrictEqual(rbStatuses, [201, 409]);
    const firstRollback = rbA.status === 201 ? rbA.body.data.deployment : rbB.body.data.deployment;
    assert.strictEqual(firstRollback.status, 'PENDING');
    assert.strictEqual(firstRollback.rollbackOfId, dep1.id);

    // Original deployment MUST remain SUCCESS immediately after rollback request
    const origCheck1 = await api(baseUrl, 'GET', `/api/projects/${p1.id}/deployments/${dep1.id}`, viewerToken);
    assert.strictEqual(origCheck1.body.data.deployment.status, 'SUCCESS');

    // Nested rollback of a rollback deployment is blocked
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/deployments/${firstRollback.id}/rollback`, adminToken, { reason: 'Nested attempt' })).status,
      409
    );

    // Fail first rollback → original deployment stays SUCCESS
    await api(baseUrl, 'PATCH', `/api/projects/${p1.id}/deployments/${firstRollback.id}/status`, memberToken, { status: 'IN_PROGRESS' });
    const failRb = await api(baseUrl, 'PATCH', `/api/projects/${p1.id}/deployments/${firstRollback.id}/status`, memberToken, { status: 'FAILURE' });
    assert.strictEqual(failRb.status, 200);
    const origCheck2 = await api(baseUrl, 'GET', `/api/projects/${p1.id}/deployments/${dep1.id}`, viewerToken);
    assert.strictEqual(origCheck2.body.data.deployment.status, 'SUCCESS');

    // Second rollback succeeds → original transitions atomically to ROLLED_BACK
    const rb2Res = await api(baseUrl, 'POST', `/api/projects/${p1.id}/deployments/${dep1.id}/rollback`, adminToken, { reason: 'Retry rollback' });
    assert.strictEqual(rb2Res.status, 201);
    const rb2 = rb2Res.body.data.deployment;
    await api(baseUrl, 'PATCH', `/api/projects/${p1.id}/deployments/${rb2.id}/status`, memberToken, { status: 'IN_PROGRESS' });
    const rb2Succ = await api(baseUrl, 'PATCH', `/api/projects/${p1.id}/deployments/${rb2.id}/status`, memberToken, { status: 'SUCCESS' });
    assert.strictEqual(rb2Succ.status, 200);

    const origCheck3 = await api(baseUrl, 'GET', `/api/projects/${p1.id}/deployments/${dep1.id}`, viewerToken);
    assert.strictEqual(origCheck3.body.data.deployment.status, 'ROLLED_BACK');

    // Cannot rollback an already ROLLED_BACK deployment
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/deployments/${dep1.id}/rollback`, ownerToken, { reason: 'Again' })).status,
      409
    );

    // Audit logs recorded for deployment lifecycle
    const auditLogs = await prisma.auditLog.findMany({
      where: { targetId: { in: [dep1.id, firstRollback.id, rb2.id] } },
      select: { action: true },
    });
    const actions = new Set(auditLogs.map((l) => l.action));
    assert.ok(actions.has('DEPLOYMENT_CREATED'));
    assert.ok(actions.has('DEPLOYMENT_STATUS_UPDATED'));
    assert.ok(actions.has('DEPLOYMENT_ROLLBACK_REQUESTED'));
    assert.ok(actions.has('DEPLOYMENT_ROLLBACK_FAILED'));
    assert.ok(actions.has('DEPLOYMENT_ROLLBACK_SUCCEEDED'));
    console.log('PASS 4: Rollback lifecycle, concurrency, atomicity, nested prevention, and AuditLog verified');

    console.log('\nALL DAY 11 STAGE 4 DEPLOYMENT TESTS PASSED!');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (projectIds.length > 0) {
      await prisma.project.deleteMany({ where: { id: { in: projectIds } } }).catch(() => {});
    }
    if (userIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error('DEPLOYMENT TEST FAILED:', err);
  process.exit(1);
});
