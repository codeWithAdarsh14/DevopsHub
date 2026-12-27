const assert = require('assert');
const crypto = require('crypto');

const env = require('../src/config/env');
const { prisma } = require('../src/config/prisma');
const app = require('../src/app');
const { signAccessToken } = require('../src/utils/jwt');
const applicationService = require('../src/modules/applications/application.service');
const deploymentService = require('../src/modules/deployments/deployment.service');
const incidentService = require('../src/modules/incidents/incident.service');
const notificationService = require('../src/modules/notifications/notification.service');
const webhookService = require('../src/modules/github/webhook.service');
const {
  buildIncidentEventPayload,
  buildNotificationPayload,
  publishIncidentEvent,
  publishNotificationCreated,
} = require('../src/config/realtime');

const TAG = `d12s4-${crypto.randomUUID().slice(0, 8)}`;
const TEST_WEBHOOK_SECRET = 'd12s4-webhook-secret';

function signWebhook(rawBody) {
  return `sha256=${crypto.createHmac('sha256', TEST_WEBHOOK_SECRET).update(rawBody).digest('hex')}`;
}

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

function makeFakeBroadcaster() {
  const emitted = [];
  return {
    emitted,
    to(room) {
      return {
        emit(event, payload) {
          emitted.push({ room, event, payload });
        },
      };
    },
  };
}

async function run() {
  const origSecret = env.githubWebhookSecret;
  env.githubWebhookSecret = TEST_WEBHOOK_SECRET;

  const userIds = [];
  const projectIds = [];
  const installationIds = [];
  const deliveryIds = [];

  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const [owner, member, otherOwner] = await Promise.all([
      prisma.user.create({ data: { email: `${TAG}-owner@test.local`, name: 'Owner' } }),
      prisma.user.create({ data: { email: `${TAG}-member@test.local`, name: 'Member' } }),
      prisma.user.create({ data: { email: `${TAG}-other@test.local`, name: 'Other' } }),
    ]);
    userIds.push(owner.id, member.id, otherOwner.id);

    const ownerToken = signAccessToken({ sub: owner.id });
    const memberToken = signAccessToken({ sub: member.id });
    const otherToken = signAccessToken({ sub: otherOwner.id });

    const ghInstExtId = BigInt(Math.floor(Math.random() * 1e9) + 1e9);
    const ghRepoExtId = BigInt(Math.floor(Math.random() * 1e9) + 2e9);
    const ghWfExtId = BigInt(Math.floor(Math.random() * 1e9) + 3e9);
    const ghRunExtId = BigInt(Math.floor(Math.random() * 1e9) + 4e9);

    const inst = await prisma.gitHubInstallation.create({
      data: {
        userId: owner.id,
        installationId: ghInstExtId,
        accountLogin: 'org-test',
        accountType: 'Organization',
      },
    });
    installationIds.push(inst.id);

    const p1 = await prisma.project.create({
      data: {
        userId: owner.id,
        installationId: inst.id,
        name: `${TAG}-P1`,
        githubRepoId: ghRepoExtId,
        repoFullName: 'org-test/repo',
        members: {
          create: [
            { userId: owner.id, role: 'OWNER' },
            { userId: member.id, role: 'MEMBER' },
          ],
        },
      },
    });
    projectIds.push(p1.id);

    const app1 = await prisma.application.create({
      data: { projectId: p1.id, name: 'API', slug: 'api' },
    });
    const env1 = await prisma.environment.create({
      data: {
        applicationId: app1.id,
        name: 'prod',
        type: 'PRODUCTION',
        url: 'https://example.com',
      },
    });
    await prisma.pipeline.create({
      data: {
        projectId: p1.id,
        name: 'CI',
        githubWorkflowId: ghWfExtId,
        workflowPath: '.github/workflows/ci.yml',
        isActive: true,
      },
    });

    // 1. Concurrent UNHEALTHY health checks create exactly ONE active HEALTH_CHECK incident
    const failHealthCheck = async () => ({
      status: 'UNHEALTHY',
      statusCode: 503,
      checkedAt: new Date(),
      reason: 'unexpected_status',
    });
    await Promise.all([
      applicationService.runEnvironmentHealthCheck(p1.id, app1.id, env1.id, { healthCheckFn: failHealthCheck }),
      applicationService.runEnvironmentHealthCheck(p1.id, app1.id, env1.id, { healthCheckFn: failHealthCheck }),
    ]);

    const hcIncidents = await prisma.incident.findMany({
      where: { projectId: p1.id, source: 'HEALTH_CHECK' },
      include: { events: true },
    });
    assert.strictEqual(hcIncidents.length, 1);
    assert.strictEqual(hcIncidents[0].status, 'OPEN');
    assert.strictEqual(hcIncidents[0].createdById, null);
    assert.strictEqual(hcIncidents[0].events[0].type, 'AUTOMATICALLY_CREATED');
    assert.strictEqual(hcIncidents[0].description.includes('10.0.'), false);

    // Healthy check does NOT auto-resolve incident
    await applicationService.runEnvironmentHealthCheck(p1.id, app1.id, env1.id, {
      healthCheckFn: async () => ({
        status: 'HEALTHY',
        statusCode: 200,
        checkedAt: new Date(),
        reason: 'ok',
      }),
    });
    const hcStillOpen = await prisma.incident.findUnique({ where: { id: hcIncidents[0].id } });
    assert.strictEqual(hcStillOpen.status, 'OPEN');

    // Resolving preserves history; subsequent UNHEALTHY creates a NEW incident (does not reopen resolved)
    await incidentService.resolveIncident(p1.id, hcIncidents[0].id, owner.id, { resolutionSummary: 'Fixed' });
    await applicationService.runEnvironmentHealthCheck(p1.id, app1.id, env1.id, { healthCheckFn: failHealthCheck });
    const hcAll = await prisma.incident.findMany({
      where: { projectId: p1.id, source: 'HEALTH_CHECK' },
      orderBy: { createdAt: 'asc' },
    });
    assert.strictEqual(hcAll.length, 2);
    assert.strictEqual(hcAll[0].status, 'RESOLVED');
    assert.strictEqual(hcAll[1].status, 'OPEN');
    console.log('PASS 1: Concurrent health-check auto-incidents deduped, no auto-resolve, history preserved');

    // 2. Deployment FAILURE creates exactly ONE DEPLOYMENT_FAILURE incident + emits post-commit
    const dep = await deploymentService.createDeployment(p1.id, member.id, {
      applicationId: app1.id,
      environmentId: env1.id,
      version: 'v2.0.0',
    });
    await deploymentService.updateDeploymentStatus(p1.id, dep.id, member.id, 'IN_PROGRESS');
    const depEmitter = makeFakeBroadcaster();
    await deploymentService.updateDeploymentStatus(p1.id, dep.id, member.id, 'FAILURE', { io: depEmitter });

    const depIncidents = await prisma.incident.findMany({
      where: { projectId: p1.id, deploymentId: dep.id, source: 'DEPLOYMENT_FAILURE' },
    });
    assert.strictEqual(depIncidents.length, 1);
    assert.ok(depEmitter.emitted.some((e) => e.room === `project:${p1.id}` && e.event === 'incident:created'));
    assert.ok(depEmitter.emitted.some((e) => e.room === `user:${owner.id}` && e.event === 'notification:created'));
    assert.ok(depEmitter.emitted.some((e) => e.room === `user:${member.id}` && e.event === 'notification:created'));
    console.log('PASS 2: Deployment FAILURE creates auto-incident and broadcasts post-commit events');

    // 3. Pipeline terminal FAILURE webhook creates ONE PIPELINE_FAILURE incident; duplicate delivery ignored
    const deliv1 = `${TAG}-wf-1`;
    const deliv2 = `${TAG}-wf-2`;
    deliveryIds.push(deliv1, deliv2);
    const wfPayload = Buffer.from(
      JSON.stringify({
        action: 'completed',
        installation: { id: Number(ghInstExtId) },
        repository: { id: Number(ghRepoExtId) },
        workflow_run: {
          id: Number(ghRunExtId),
          workflow_id: Number(ghWfExtId),
          run_number: 7,
          run_attempt: 1,
          status: 'completed',
          conclusion: 'failure',
          head_branch: 'main',
          head_sha: 'deadbeef',
          event: 'push',
          completed_at: new Date().toISOString(),
        },
      }),
      'utf8'
    );
    await webhookService.processWebhook({
      rawBody: wfPayload,
      signatureHeader: signWebhook(wfPayload),
      deliveryId: deliv1,
      event: 'workflow_run',
    });
    // Duplicate delivery with new deliveryId (terminal_state_protected / duplicate_terminal_ignored)
    await webhookService.processWebhook({
      rawBody: wfPayload,
      signatureHeader: signWebhook(wfPayload),
      deliveryId: deliv2,
      event: 'workflow_run',
    });

    const pipeIncidents = await prisma.incident.findMany({
      where: { projectId: p1.id, source: 'PIPELINE_FAILURE' },
    });
    assert.strictEqual(pipeIncidents.length, 1);

    // Failed rerun (runAttempt = 2) intentionally creates a separate attempt-level incident
    // without modifying the attempt-1 incident.
    const delivRerun = `${TAG}-wf-rerun-2`;
    deliveryIds.push(delivRerun);
    const wfRerunPayload = Buffer.from(
      JSON.stringify({
        action: 'completed',
        installation: { id: Number(ghInstExtId) },
        repository: { id: Number(ghRepoExtId) },
        workflow_run: {
          id: Number(ghRunExtId),
          workflow_id: Number(ghWfExtId),
          run_number: 7,
          run_attempt: 2,
          status: 'completed',
          conclusion: 'failure',
          head_branch: 'main',
          head_sha: 'deadbeef',
          event: 'push',
          completed_at: new Date().toISOString(),
        },
      }),
      'utf8'
    );
    await webhookService.processWebhook({
      rawBody: wfRerunPayload,
      signatureHeader: signWebhook(wfRerunPayload),
      deliveryId: delivRerun,
      event: 'workflow_run',
    });
    const pipeIncidentsAfterRerun = await prisma.incident.findMany({
      where: { projectId: p1.id, source: 'PIPELINE_FAILURE' },
      orderBy: { createdAt: 'asc' },
    });
    assert.strictEqual(pipeIncidentsAfterRerun.length, 2);
    assert.strictEqual(pipeIncidentsAfterRerun[0].id, pipeIncidents[0].id);
    assert.strictEqual(pipeIncidentsAfterRerun[0].status, 'OPEN');
    assert.strictEqual(pipeIncidentsAfterRerun[1].status, 'OPEN');
    console.log('PASS 3: Pipeline terminal FAILURE deduped; duplicate webhook ignored; failed rerun attempt=2 creates distinct incident');

    // 4. Notification APIs: isolation, pagination, unread count, self-action exclusion, mark-one & mark-all
    const ownerUnreadBefore = await api(baseUrl, 'GET', '/api/notifications/unread-count', ownerToken);
    assert.strictEqual(ownerUnreadBefore.status, 200);
    assert.ok(ownerUnreadBefore.body.data.unreadCount >= 1);

    const otherNotifs = await api(baseUrl, 'GET', '/api/notifications', otherToken);
    assert.strictEqual(otherNotifs.status, 200);
    assert.strictEqual(otherNotifs.body.data.notifications.length, 0);

    const ownerList = await api(baseUrl, 'GET', '/api/notifications?page=1&limit=10&unreadOnly=true', ownerToken);
    assert.strictEqual(ownerList.status, 200);
    const firstNotifId = ownerList.body.data.notifications[0].id;

    // Cross-user mark-read rejected (404)
    assert.strictEqual(
      (await api(baseUrl, 'PATCH', `/api/notifications/${firstNotifId}/read`, otherToken)).status,
      404
    );

    const markedOne = await api(baseUrl, 'PATCH', `/api/notifications/${firstNotifId}/read`, ownerToken);
    assert.strictEqual(markedOne.status, 200);
    assert.ok(markedOne.body.data.notification.readAt);

    // Self-action exclusion: member acknowledges incident -> only owner gets notified
    const memberUnreadBeforeAck = (await notificationService.getUnreadCountForUser(member.id)).unreadCount;
    const ownerUnreadBeforeAck = (await notificationService.getUnreadCountForUser(owner.id)).unreadCount;
    await incidentService.acknowledgeIncident(p1.id, hcAll[1].id, member.id);
    assert.strictEqual((await notificationService.getUnreadCountForUser(member.id)).unreadCount, memberUnreadBeforeAck);
    assert.strictEqual((await notificationService.getUnreadCountForUser(owner.id)).unreadCount, ownerUnreadBeforeAck + 1);

    const markedAll = await api(baseUrl, 'POST', '/api/notifications/read-all', ownerToken);
    assert.strictEqual(markedAll.status, 200);
    const ownerUnreadAfter = await api(baseUrl, 'GET', '/api/notifications/unread-count', ownerToken);
    assert.strictEqual(ownerUnreadAfter.body.data.unreadCount, 0);
    console.log('PASS 4: Notification APIs, cross-user isolation, self-action exclusion, mark-one/mark-all verified');

    // 5. Payload allowlist check for realtime events
    const io = makeFakeBroadcaster();
    await publishIncidentEvent({
      projectId: p1.id,
      eventName: 'incident:created',
      incident: { ...hcAll[1], secretUrl: 'https://internal', internalIp: '10.0.0.1' },
      io,
    });
    assert.strictEqual(io.emitted[0].payload.secretUrl, undefined);
    assert.strictEqual(io.emitted[0].payload.internalIp, undefined);
    assert.strictEqual(buildIncidentEventPayload({ projectId: p1.id, incident: { ...hcAll[1], dedupeKey: 'x' } }).dedupeKey, undefined);
    await publishNotificationCreated({
      notification: { id: 'n1', userId: owner.id, projectId: p1.id, incidentId: hcAll[1].id, type: 'INCIDENT_OPENED', title: 'T', message: 'M' },
      io,
    });
    assert.strictEqual(io.emitted[1].room, `user:${owner.id}`);
    assert.strictEqual(buildNotificationPayload({ id: 'n1', type: 'INCIDENT_OPENED', title: 'T', message: 'M', userId: owner.id }).userId, undefined);
    console.log('PASS 5: Realtime incident & notification payloads sanitized and room-scoped');

    console.log('\nALL DAY 12 STAGE 4 AUTO-INCIDENT & NOTIFICATION TESTS PASSED!');
  } finally {
    env.githubWebhookSecret = origSecret;
    await new Promise((resolve) => server.close(resolve));
    if (deliveryIds.length > 0) {
      await prisma.gitHubWebhookDelivery.deleteMany({ where: { deliveryId: { in: deliveryIds } } }).catch(() => {});
    }
    if (projectIds.length > 0) {
      await prisma.project.deleteMany({ where: { id: { in: projectIds } } }).catch(() => {});
    }
    if (installationIds.length > 0) {
      await prisma.gitHubInstallation.deleteMany({ where: { id: { in: installationIds } } }).catch(() => {});
    }
    if (userIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error('STAGE 4 TEST FAILED:', err);
  process.exit(1);
});
