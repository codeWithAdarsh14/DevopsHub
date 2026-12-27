const assert = require('assert');
const crypto = require('crypto');

const { prisma } = require('../src/config/prisma');
const app = require('../src/app');
const { signAccessToken } = require('../src/utils/jwt');

const TAG = `d12s3-${crypto.randomUUID().slice(0, 8)}`;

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
    const [owner, member, viewer, otherOwner, superAdmin] = await Promise.all([
      prisma.user.create({ data: { email: `${TAG}-owner@test.local`, name: 'Owner' } }),
      prisma.user.create({ data: { email: `${TAG}-member@test.local`, name: 'Member' } }),
      prisma.user.create({ data: { email: `${TAG}-viewer@test.local`, name: 'Viewer' } }),
      prisma.user.create({ data: { email: `${TAG}-other@test.local`, name: 'Other' } }),
      prisma.user.create({
        data: { email: `${TAG}-sa@test.local`, name: 'SA', role: 'SUPER_ADMIN' },
      }),
    ]);
    userIds.push(owner.id, member.id, viewer.id, otherOwner.id, superAdmin.id);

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
      prisma.application.create({ data: { projectId: p1.id, name: 'API', slug: 'api' } }),
      prisma.application.create({ data: { projectId: p2.id, name: 'Other', slug: 'other' } }),
      prisma.pipeline.create({ data: { projectId: p1.id, name: 'CI', workflowPath: '.github/workflows/ci.yml' } }),
      prisma.pipeline.create({ data: { projectId: p2.id, name: 'Other CI', workflowPath: '.github/workflows/ci.yml' } }),
    ]);

    const [env1, env2, dep1, dep2, exec1, exec2] = await Promise.all([
      prisma.environment.create({
        data: { applicationId: app1.id, name: 'prod', type: 'PRODUCTION', lastHealthStatus: 'UNHEALTHY' },
      }),
      prisma.environment.create({
        data: { applicationId: app2.id, name: 'prod', type: 'PRODUCTION', lastHealthStatus: 'HEALTHY' },
      }),
      prisma.deployment.create({
        data: { projectId: p1.id, environment: 'prod', status: 'FAILURE' },
      }),
      prisma.deployment.create({
        data: { projectId: p2.id, environment: 'prod', status: 'SUCCESS' },
      }),
      prisma.pipelineExecution.create({
        data: { pipelineId: pipe1.id, status: 'FAILURE', conclusion: 'failure' },
      }),
      prisma.pipelineExecution.create({
        data: { pipelineId: pipe2.id, status: 'SUCCESS', conclusion: 'success' },
      }),
    ]);

    // 1. Creation, validation, forbidden fields, RBAC, SUPER_ADMIN, cross-project checks
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents`, viewerToken, { title: 'Outage' })).status,
      403
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents`, saToken, { title: 'Outage' })).status,
      404
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents`, memberToken, { title: 'Outage', source: 'HEALTH_CHECK' })).status,
      400
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents`, memberToken, { title: 'Outage', status: 'RESOLVED' })).status,
      400
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents`, memberToken, { title: 'Outage', environmentId: env1.id })).status,
      400
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents`, memberToken, { title: 'Outage', applicationId: app2.id })).status,
      404
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents`, memberToken, { title: 'Outage', applicationId: app1.id, environmentId: env2.id })).status,
      404
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents`, memberToken, { title: 'Outage', deploymentId: dep2.id })).status,
      404
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents`, memberToken, { title: 'Outage', executionId: exec2.id })).status,
      404
    );

    const createRes = await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents`, memberToken, {
      title: 'Production API 503',
      description: 'Health checks failing continuously',
      severity: 'CRITICAL',
      applicationId: app1.id,
      environmentId: env1.id,
      deploymentId: dep1.id,
      executionId: exec1.id,
    });
    assert.strictEqual(createRes.status, 201);
    const inc1 = createRes.body.data.incident;
    assert.strictEqual(inc1.status, 'OPEN');
    assert.strictEqual(inc1.source, 'MANUAL');
    assert.strictEqual(inc1.severity, 'CRITICAL');
    assert.strictEqual(inc1.createdById, member.id);
    assert.strictEqual(inc1.events.length, 1);
    assert.strictEqual(inc1.events[0].type, 'CREATED');
    console.log('PASS 1: Creation, validation, RBAC, SUPER_ADMIN, and cross-project checks verified');

    // 2. Listing, filters, pagination, and detail IDOR
    const listRes = await api(
      baseUrl,
      'GET',
      `/api/projects/${p1.id}/incidents?page=1&limit=10&status=OPEN&severity=CRITICAL&applicationId=${app1.id}&environmentId=${env1.id}`,
      viewerToken
    );
    assert.strictEqual(listRes.status, 200);
    assert.strictEqual(listRes.body.data.incidents.length, 1);
    assert.strictEqual(listRes.body.data.pagination.total, 1);
    assert.strictEqual(
      (await api(baseUrl, 'GET', `/api/projects/${p2.id}/incidents/${inc1.id}`, otherToken)).status,
      404
    );
    console.log('PASS 2: Filtered pagination and cross-project detail IDOR verified');

    // 3. Update, concurrent acknowledge, resolve, and terminal immutability
    const updRes = await api(baseUrl, 'PATCH', `/api/projects/${p1.id}/incidents/${inc1.id}`, memberToken, {
      severity: 'HIGH',
      title: 'Production API degraded',
    });
    assert.strictEqual(updRes.status, 200);
    assert.strictEqual(updRes.body.data.incident.severity, 'HIGH');

    const [ackA, ackB] = await Promise.all([
      api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents/${inc1.id}/acknowledge`, memberToken),
      api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents/${inc1.id}/acknowledge`, memberToken),
    ]);
    assert.deepStrictEqual([ackA.status, ackB.status].sort(), [200, 409]);

    const resRes = await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents/${inc1.id}/resolve`, memberToken, {
      resolutionSummary: 'Restarted upstream service',
    });
    assert.strictEqual(resRes.status, 200);
    const resolved = resRes.body.data.incident;
    assert.strictEqual(resolved.status, 'RESOLVED');
    assert.ok(resolved.resolvedAt);
    assert.strictEqual(resolved.resolutionSummary, 'Restarted upstream service');
    assert.deepStrictEqual(
      resolved.events.map((e) => e.type),
      ['CREATED', 'UPDATED', 'ACKNOWLEDGED', 'RESOLVED']
    );

    // Terminal state immutable
    assert.strictEqual(
      (await api(baseUrl, 'PATCH', `/api/projects/${p1.id}/incidents/${inc1.id}`, memberToken, { title: 'Edit after resolve' })).status,
      409
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents/${inc1.id}/acknowledge`, memberToken)).status,
      409
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents/${inc1.id}/resolve`, memberToken)).status,
      409
    );

    // Verify AuditLog consistency
    const audits = await prisma.auditLog.findMany({
      where: { targetId: inc1.id },
      select: { action: true },
    });
    const actions = new Set(audits.map((a) => a.action));
    assert.ok(actions.has('INCIDENT_CREATED'));
    assert.ok(actions.has('INCIDENT_UPDATED'));
    assert.ok(actions.has('INCIDENT_ACKNOWLEDGED'));
    assert.ok(actions.has('INCIDENT_RESOLVED'));
    console.log('PASS 3: Lifecycle transitions, concurrency, timeline ordering, terminal immutability, and AuditLog verified');

    // 4. OPEN -> RESOLVED direct shortcut & Observability summary isolation
    const inc2Res = await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents`, memberToken, {
      title: 'Quick issue',
      severity: 'LOW',
    });
    assert.strictEqual(inc2Res.status, 201);

    const summaryRes = await api(baseUrl, 'GET', `/api/projects/${p1.id}/observability/summary`, viewerToken);
    assert.strictEqual(summaryRes.status, 200);
    const s1 = summaryRes.body.data.summary;
    assert.strictEqual(s1.incidents.OPEN.total, 1);
    assert.strictEqual(s1.incidents.OPEN.bySeverity.LOW, 1);
    assert.strictEqual(s1.environments.UNHEALTHY, 1);
    assert.strictEqual(s1.environments.HEALTHY, 0);
    assert.strictEqual(s1.recentDeployments.FAILURE, 1);
    assert.strictEqual(s1.recentExecutions.FAILURE, 1);

    // SUPER_ADMIN without membership denied
    assert.strictEqual(
      (await api(baseUrl, 'GET', `/api/projects/${p1.id}/observability/summary`, saToken)).status,
      404
    );

    const inc2Resolved = await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents/${inc2Res.body.data.incident.id}/resolve`, memberToken);
    assert.strictEqual(inc2Resolved.status, 200);
    console.log('PASS 4: Direct OPEN->RESOLVED and project-isolated observability summary verified');

    // 5. Additional Stage 3 gap coverage:
    //    - VIEWER 403 on PATCH / acknowledge / resolve
    //    - Concurrent acknowledge vs resolve preserves valid terminal RESOLVED state
    //    - Empty project observability summary returns zeros
    //    - 7-day observability window excludes 8-day-old deployments & executions
    const inc3Res = await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents`, memberToken, {
      title: 'Race & RBAC test incident',
      severity: 'MEDIUM',
    });
    assert.strictEqual(inc3Res.status, 201);
    const inc3Id = inc3Res.body.data.incident.id;

    assert.strictEqual(
      (await api(baseUrl, 'PATCH', `/api/projects/${p1.id}/incidents/${inc3Id}`, viewerToken, { title: 'Nope' })).status,
      403
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents/${inc3Id}/acknowledge`, viewerToken)).status,
      403
    );
    assert.strictEqual(
      (await api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents/${inc3Id}/resolve`, viewerToken)).status,
      403
    );

    const [raceAck, raceResolve] = await Promise.all([
      api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents/${inc3Id}/acknowledge`, memberToken),
      api(baseUrl, 'POST', `/api/projects/${p1.id}/incidents/${inc3Id}/resolve`, memberToken),
    ]);
    assert.strictEqual(raceResolve.status, 200);
    assert.ok([200, 409].includes(raceAck.status));
    const inc3Final = await api(baseUrl, 'GET', `/api/projects/${p1.id}/incidents/${inc3Id}`, viewerToken);
    assert.strictEqual(inc3Final.status, 200);
    assert.strictEqual(inc3Final.body.data.incident.status, 'RESOLVED');

    // Empty project zero counts & 8-day-old record excluded from 7-day window
    const emptyProject = await prisma.project.create({
      data: {
        userId: owner.id,
        name: `${TAG}-EMPTY`,
        members: { create: [{ userId: owner.id, role: 'OWNER' }, { userId: viewer.id, role: 'VIEWER' }] },
      },
    });
    projectIds.push(emptyProject.id);

    const emptySummaryRes = await api(baseUrl, 'GET', `/api/projects/${emptyProject.id}/observability/summary`, viewerToken);
    assert.strictEqual(emptySummaryRes.status, 200);
    const es = emptySummaryRes.body.data.summary;
    assert.strictEqual(es.incidents.OPEN.total, 0);
    assert.strictEqual(es.incidents.ACKNOWLEDGED.total, 0);
    assert.strictEqual(es.environments.HEALTHY, 0);
    assert.strictEqual(es.environments.UNHEALTHY, 0);
    assert.strictEqual(es.environments.UNKNOWN, 0);
    assert.strictEqual(es.recentDeployments.SUCCESS, 0);
    assert.strictEqual(es.recentExecutions.FAILURE, 0);

    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    const oldPipe = await prisma.pipeline.create({
      data: { projectId: emptyProject.id, name: 'Old CI', workflowPath: '.github/workflows/old.yml' },
    });
    await Promise.all([
      prisma.deployment.create({
        data: { projectId: emptyProject.id, environment: 'prod', status: 'FAILURE', createdAt: eightDaysAgo },
      }),
      prisma.pipelineExecution.create({
        data: { pipelineId: oldPipe.id, status: 'FAILURE', conclusion: 'failure', createdAt: eightDaysAgo },
      }),
    ]);

    const boundaryRes = await api(baseUrl, 'GET', `/api/projects/${emptyProject.id}/observability/summary`, viewerToken);
    assert.strictEqual(boundaryRes.status, 200);
    assert.strictEqual(boundaryRes.body.data.summary.recentDeployments.FAILURE, 0);
    assert.strictEqual(boundaryRes.body.data.summary.recentExecutions.FAILURE, 0);
    console.log('PASS 5: VIEWER mutation blocks, concurrent ack/resolve, empty summary, and 7-day boundary verified');

    console.log('\nALL DAY 12 STAGE 3 INCIDENT & OBSERVABILITY TESTS PASSED!');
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
  console.error('INCIDENT TEST FAILED:', err);
  process.exit(1);
});
