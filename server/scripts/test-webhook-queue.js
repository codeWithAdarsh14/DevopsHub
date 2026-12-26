const assert = require('assert');
const crypto = require('crypto');
const http = require('http');

const env = require('../src/config/env');
const { prisma } = require('../src/config/prisma');
const app = require('../src/app');
const AppError = require('../src/utils/appError');
const webhookService = require('../src/modules/github/webhook.service');
const { processWebhookJob } = require('../worker/webhookProcessor');
const { reconcileWebhookDeliveries } = require('../worker/reconcileWebhooks');
const { startWebhookWorker } = require('../worker/webhook.worker');

const TEST_SECRET = 'stage3-test-webhook-secret-key';
const RUN_TAG = `stage3-${crypto.randomUUID().slice(0, 8)}`;

function sign(rawBody, secret = TEST_SECRET) {
  return `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

function makeFakeQueue() {
  const jobs = new Map();
  let failAdd = false;
  let failGetJob = false;

  const queue = {
    jobs,
    setFailAdd(val) {
      failAdd = val;
    },
    setFailGetJob(val) {
      failGetJob = val;
    },
    async add(name, data, opts = {}) {
      if (failAdd) {
        throw new Error('Redis connection refused');
      }
      const id = opts.jobId || crypto.randomUUID();
      if (jobs.has(id)) {
        return jobs.get(id);
      }
      const entry = {
        id,
        name,
        data,
        opts: { attempts: 5, ...opts },
        state: 'waiting',
        removed: false,
        async getState() {
          return this.state;
        },
        async remove() {
          this.removed = true;
          jobs.delete(id);
        },
      };
      jobs.set(id, entry);
      return entry;
    },
    async getJob(id) {
      if (failGetJob) {
        throw new Error('Redis unavailable');
      }
      return jobs.get(id) || null;
    },
    seedJob(id, state, data = {}) {
      const entry = {
        id,
        name: 'github-webhook',
        data,
        opts: { attempts: 5 },
        state,
        removed: false,
        async getState() {
          return this.state;
        },
        async remove() {
          this.removed = true;
          jobs.delete(id);
        },
      };
      jobs.set(id, entry);
      return entry;
    },
  };

  return queue;
}

async function postWebhook(baseUrl, { deliveryId, event, payload, secret = TEST_SECRET }) {
  const rawBody = Buffer.from(JSON.stringify(payload), 'utf8');
  return new Promise((resolve, reject) => {
    const url = new URL('/api/github/webhooks', baseUrl);
    const req = http.request(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': rawBody.length,
          'X-GitHub-Delivery': deliveryId,
          'X-GitHub-Event': event,
          'X-Hub-Signature-256': sign(rawBody, secret),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          resolve({ status: res.statusCode, body: JSON.parse(data) });
        });
      }
    );
    req.on('error', reject);
    req.write(rawBody);
    req.end();
  });
}

async function run() {
  const originalSecret = env.githubWebhookSecret;
  const originalQueueFlag = env.enableWebhookQueue;
  env.githubWebhookSecret = TEST_SECRET;

  const createdDeliveryIds = [];
  const track = (id) => {
    createdDeliveryIds.push(id);
    return id;
  };

  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Worker does not start when ENABLE_WEBHOOK_QUEUE=false
    env.enableWebhookQueue = false;
    const noWorker = await startWebhookWorker();
    assert.strictEqual(noWorker, null);
    console.log('PASS 1: Worker does not start or connect to Redis when queue mode is disabled');

    // 2. Queue disabled: HTTP endpoint preserves synchronous 200 processing
    const syncDeliveryId = track(`${RUN_TAG}-sync`);
    const syncRes = await postWebhook(baseUrl, {
      deliveryId: syncDeliveryId,
      event: 'ping',
      payload: { zen: 'keep it simple' },
    });
    assert.strictEqual(syncRes.status, 200);
    assert.strictEqual(syncRes.body.data.status, 'PROCESSED');
    const syncRow = await prisma.gitHubWebhookDelivery.findUnique({
      where: { deliveryId: syncDeliveryId },
    });
    assert.strictEqual(syncRow.status, 'PROCESSED');
    assert.strictEqual(syncRow.queuedAt, null);
    console.log('PASS 2: Queue disabled preserves synchronous HTTP 200 processing');

    // 3. Successful enqueue returns HTTP 202 with deterministic jobId = deliveryId and queuedAt set
    const queue = makeFakeQueue();
    const enqId = track(`${RUN_TAG}-enqueue`);
    const enqRaw = Buffer.from(JSON.stringify({ action: 'created', zen: 'ok' }), 'utf8');
    const enqRes = await webhookService.enqueueWebhook({
      rawBody: enqRaw,
      signatureHeader: sign(enqRaw),
      deliveryId: enqId,
      event: 'ping',
      queue,
    });
    assert.strictEqual(enqRes.httpStatus, 202);
    assert.strictEqual(enqRes.queued, true);
    assert.strictEqual(enqRes.duplicate, false);
    assert.strictEqual(queue.jobs.has(enqId), true);
    const enqRow = await prisma.gitHubWebhookDelivery.findUnique({
      where: { deliveryId: enqId },
    });
    assert.strictEqual(enqRow.status, 'RECEIVED');
    assert.ok(enqRow.queuedAt instanceof Date);

    // Duplicate delivery while queued returns 202 idempotently
    const dupRes = await webhookService.enqueueWebhook({
      rawBody: enqRaw,
      signatureHeader: sign(enqRaw),
      deliveryId: enqId,
      event: 'ping',
      queue,
    });
    assert.strictEqual(dupRes.httpStatus, 202);
    assert.strictEqual(dupRes.duplicate, true);
    assert.strictEqual(queue.jobs.size, 1);
    console.log('PASS 3: Successful enqueue sets queuedAt, uses deterministic jobId, returns 202');

    // 4. Redis enqueue failure marks delivery FAILED and returns 503; immediate retry recovers cleanly
    const failId = track(`${RUN_TAG}-redis-fail`);
    const failRaw = Buffer.from(JSON.stringify({ action: 'created' }), 'utf8');
    queue.setFailAdd(true);
    let enqueueErr = null;
    try {
      await webhookService.enqueueWebhook({
        rawBody: failRaw,
        signatureHeader: sign(failRaw),
        deliveryId: failId,
        event: 'ping',
        queue,
      });
    } catch (err) {
      enqueueErr = err;
    }
    assert.ok(enqueueErr instanceof AppError);
    assert.strictEqual(enqueueErr.statusCode, 503);
    const failedRow = await prisma.gitHubWebhookDelivery.findUnique({
      where: { deliveryId: failId },
    });
    assert.strictEqual(failedRow.status, 'FAILED');
    assert.strictEqual(failedRow.queuedAt, null);

    // Retry once Redis recovers
    queue.setFailAdd(false);
    const retryRes = await webhookService.enqueueWebhook({
      rawBody: failRaw,
      signatureHeader: sign(failRaw),
      deliveryId: failId,
      event: 'ping',
      queue,
    });
    assert.strictEqual(retryRes.httpStatus, 202);
    assert.strictEqual(retryRes.queued, true);
    const recoveredRow = await prisma.gitHubWebhookDelivery.findUnique({
      where: { deliveryId: failId },
    });
    assert.strictEqual(recoveredRow.status, 'RECEIVED');
    assert.ok(recoveredRow.queuedAt instanceof Date);
    console.log('PASS 4: Redis enqueue failure marks FAILED + 503; retry reclaims and enqueues 202');

    // 5. Scenario A: enqueue succeeded before crash (queuedAt = null in DB, job exists in Redis)
    const scenAId = track(`${RUN_TAG}-scenario-a`);
    await prisma.gitHubWebhookDelivery.create({
      data: {
        deliveryId: scenAId,
        event: 'ping',
        action: 'created',
        status: 'RECEIVED',
        queuedAt: null,
      },
    });
    queue.seedJob(scenAId, 'waiting');
    const scenARaw = Buffer.from(JSON.stringify({ action: 'created' }), 'utf8');
    const scenARes = await webhookService.enqueueWebhook({
      rawBody: scenARaw,
      signatureHeader: sign(scenARaw),
      deliveryId: scenAId,
      event: 'ping',
      queue,
    });
    assert.strictEqual(scenARes.httpStatus, 202);
    assert.strictEqual(scenARes.healed, true);
    const scenARow = await prisma.gitHubWebhookDelivery.findUnique({
      where: { deliveryId: scenAId },
    });
    assert.ok(scenARow.queuedAt instanceof Date);

    // When Redis is unreachable for unqueued RECEIVED row, fail closed with 503
    const scenAUnavailId = track(`${RUN_TAG}-scenario-a-503`);
    await prisma.gitHubWebhookDelivery.create({
      data: {
        deliveryId: scenAUnavailId,
        event: 'ping',
        action: 'created',
        status: 'RECEIVED',
        queuedAt: null,
      },
    });
    queue.setFailGetJob(true);
    let unavailErr = null;
    try {
      await webhookService.enqueueWebhook({
        rawBody: scenARaw,
        signatureHeader: sign(scenARaw),
        deliveryId: scenAUnavailId,
        event: 'ping',
        queue,
      });
    } catch (err) {
      unavailErr = err;
    }
    queue.setFailGetJob(false);
    assert.ok(unavailErr instanceof AppError);
    assert.strictEqual(unavailErr.statusCode, 503);
    console.log('PASS 5: Scenario A heals queuedAt when job exists and fails closed 503 if Redis down');

    // 6. Worker lease acquisition & concurrent worker protection
    const leaseId = track(`${RUN_TAG}-lease`);
    const leaseRow = await prisma.gitHubWebhookDelivery.create({
      data: {
        deliveryId: leaseId,
        event: 'ping',
        action: null,
        status: 'RECEIVED',
        queuedAt: new Date(),
      },
    });
    const [leaseA, leaseB] = await Promise.all([
      webhookService.acquireWorkerLease({ deliveryRecordId: leaseRow.id }),
      webhookService.acquireWorkerLease({ deliveryRecordId: leaseRow.id }),
    ]);
    assert.strictEqual(Number(leaseA.acquired) + Number(leaseB.acquired), 1);
    console.log('PASS 6: Concurrent worker lease acquisition grants exactly one lease');

    // 7. Transient retry before lease expiry releases lease safely
    const transId = track(`${RUN_TAG}-transient`);
    const transRow = await prisma.gitHubWebhookDelivery.create({
      data: {
        deliveryId: transId,
        event: 'ping',
        action: null,
        status: 'RECEIVED',
        queuedAt: new Date(),
      },
    });
    let transientErr = null;
    try {
      await processWebhookJob(
        {
          id: transId,
          attemptsMade: 0,
          opts: { attempts: 5 },
          data: { deliveryRecordId: transRow.id, deliveryId: transId, event: 'ping', action: null, payload: {} },
        },
        {
          heartbeatIntervalMs: 0,
          executeDeliveryFn: async () => {
            throw new Error('Temporary DB timeout');
          },
        }
      );
    } catch (err) {
      transientErr = err;
    }
    assert.ok(transientErr);
    const transAfter = await prisma.gitHubWebhookDelivery.findUnique({
      where: { id: transRow.id },
    });
    assert.strictEqual(transAfter.status, 'RECEIVED');
    assert.strictEqual(transAfter.processingStartedAt, null);

    // Retry succeeds immediately before 2-minute lease expiry
    const retryExec = await processWebhookJob(
      {
        id: transId,
        attemptsMade: 1,
        opts: { attempts: 5 },
        data: { deliveryRecordId: transRow.id, deliveryId: transId, event: 'ping', action: null, payload: {} },
      },
      { heartbeatIntervalMs: 0 }
    );
    assert.strictEqual(retryExec.status, 'PROCESSED');
    console.log('PASS 7: Transient failure releases lease for immediate retry before expiry');

    // 8. Exhausted retries & permanent error mark delivery FAILED
    const exhId = track(`${RUN_TAG}-exhausted`);
    const exhRow = await prisma.gitHubWebhookDelivery.create({
      data: {
        deliveryId: exhId,
        event: 'ping',
        action: null,
        status: 'RECEIVED',
        queuedAt: new Date(),
      },
    });
    let exhErr = null;
    try {
      await processWebhookJob(
        {
          id: exhId,
          attemptsMade: 4,
          opts: { attempts: 5 },
          data: { deliveryRecordId: exhRow.id, deliveryId: exhId, event: 'ping', action: null, payload: {} },
        },
        {
          heartbeatIntervalMs: 0,
          executeDeliveryFn: async () => {
            throw new Error('Still failing');
          },
        }
      );
    } catch (err) {
      exhErr = err;
    }
    assert.ok(exhErr);
    const exhAfter = await prisma.gitHubWebhookDelivery.findUnique({
      where: { id: exhRow.id },
    });
    assert.strictEqual(exhAfter.status, 'FAILED');
    assert.strictEqual(exhAfter.processingStartedAt, null);

    const permId = track(`${RUN_TAG}-permanent`);
    const permRow = await prisma.gitHubWebhookDelivery.create({
      data: {
        deliveryId: permId,
        event: 'ping',
        action: null,
        status: 'RECEIVED',
        queuedAt: new Date(),
      },
    });
    let permErr = null;
    try {
      await processWebhookJob(
        {
          id: permId,
          attemptsMade: 0,
          opts: { attempts: 5 },
          data: { deliveryRecordId: permRow.id, deliveryId: permId, event: 'ping', action: null, payload: {} },
        },
        {
          heartbeatIntervalMs: 0,
          executeDeliveryFn: async () => {
            throw new AppError('Invalid installation payload', 400);
          },
        }
      );
    } catch (err) {
      permErr = err;
    }
    assert.strictEqual(permErr?.name, 'UnrecoverableError');
    const permAfter = await prisma.gitHubWebhookDelivery.findUnique({
      where: { id: permRow.id },
    });
    assert.strictEqual(permAfter.status, 'FAILED');
    console.log('PASS 8: Exhausted retries and permanent 4xx errors mark delivery FAILED');

    // 9. Heartbeat renewal succeeds and lost lease aborts before domain mutation
    const hbId = track(`${RUN_TAG}-heartbeat`);
    const hbRow = await prisma.gitHubWebhookDelivery.create({
      data: {
        deliveryId: hbId,
        event: 'ping',
        action: null,
        status: 'RECEIVED',
        queuedAt: new Date(),
      },
    });
    let renewedLease = null;
    const hbResult = await processWebhookJob(
      {
        id: hbId,
        attemptsMade: 0,
        opts: { attempts: 5 },
        data: { deliveryRecordId: hbRow.id, deliveryId: hbId, event: 'ping', action: null, payload: {} },
      },
      {
        heartbeatIntervalMs: 0,
        beforeTransaction: async ({ getLeaseTimestamp, triggerHeartbeat }) => {
          const before = getLeaseTimestamp();
          await new Promise((r) => setTimeout(r, 15));
          await triggerHeartbeat();
          renewedLease = getLeaseTimestamp();
          assert.ok(renewedLease.getTime() > before.getTime());
        },
      }
    );
    assert.strictEqual(hbResult.status, 'PROCESSED');

    // Lost lease aborts without calling executeDeliveryFn
    const lostId = track(`${RUN_TAG}-lost-lease`);
    const lostRow = await prisma.gitHubWebhookDelivery.create({
      data: {
        deliveryId: lostId,
        event: 'ping',
        action: null,
        status: 'RECEIVED',
        queuedAt: new Date(),
      },
    });
    let domainCalled = false;
    let lostErr = null;
    try {
      await processWebhookJob(
        {
          id: lostId,
          attemptsMade: 0,
          opts: { attempts: 5 },
          data: { deliveryRecordId: lostRow.id, deliveryId: lostId, event: 'ping', action: null, payload: {} },
        },
        {
          heartbeatIntervalMs: 0,
          beforeTransaction: async ({ triggerHeartbeat }) => {
            // Simulate another worker superseding the lease before heartbeat runs
            await prisma.gitHubWebhookDelivery.update({
              where: { id: lostRow.id },
              data: { updatedAt: new Date(Date.now() + 1000) },
            });
            await triggerHeartbeat();
          },
          executeDeliveryFn: async () => {
            domainCalled = true;
          },
        }
      );
    } catch (err) {
      lostErr = err;
    }
    assert.ok(lostErr);
    assert.strictEqual(domainCalled, false);
    console.log('PASS 9: Heartbeat renews lease and lost lease aborts before domain mutation');

    // 10. Stale lease recovery (simulating hard worker crash)
    const staleId = track(`${RUN_TAG}-stale`);
    const staleTime = new Date(Date.now() - 3 * 60 * 1000);
    const staleRow = await prisma.gitHubWebhookDelivery.create({
      data: {
        deliveryId: staleId,
        event: 'ping',
        action: null,
        status: 'RECEIVED',
        queuedAt: staleTime,
        processingStartedAt: staleTime,
        updatedAt: staleTime,
      },
    });
    const staleExec = await processWebhookJob(
      {
        id: staleId,
        attemptsMade: 1,
        opts: { attempts: 5 },
        data: { deliveryRecordId: staleRow.id, deliveryId: staleId, event: 'ping', action: null, payload: {} },
      },
      { heartbeatIntervalMs: 0 }
    );
    assert.strictEqual(staleExec.status, 'PROCESSED');
    console.log('PASS 10: Stale processing lease recovered safely after crash timeout');

    // 11. Queue-state-aware reconciliation: backlog > 2 min, active, missing, failed, queuedAt=null
    const recQueue = makeFakeQueue();
    const oldTime = new Date(Date.now() - 5 * 60 * 1000);

    const backlogId = track(`${RUN_TAG}-rec-backlog`);
    await prisma.gitHubWebhookDelivery.create({
      data: {
        deliveryId: backlogId,
        event: 'ping',
        status: 'RECEIVED',
        queuedAt: oldTime,
        processingStartedAt: null,
        updatedAt: oldTime,
      },
    });
    recQueue.seedJob(backlogId, 'waiting');

    const activeId = track(`${RUN_TAG}-rec-active`);
    await prisma.gitHubWebhookDelivery.create({
      data: {
        deliveryId: activeId,
        event: 'ping',
        status: 'RECEIVED',
        queuedAt: oldTime,
        processingStartedAt: oldTime,
        updatedAt: oldTime,
      },
    });
    recQueue.seedJob(activeId, 'active');

    const missingId = track(`${RUN_TAG}-rec-missing`);
    await prisma.gitHubWebhookDelivery.create({
      data: {
        deliveryId: missingId,
        event: 'ping',
        status: 'RECEIVED',
        queuedAt: oldTime,
        processingStartedAt: null,
        updatedAt: oldTime,
      },
    });

    const failedJobId = track(`${RUN_TAG}-rec-failed`);
    await prisma.gitHubWebhookDelivery.create({
      data: {
        deliveryId: failedJobId,
        event: 'ping',
        status: 'RECEIVED',
        queuedAt: oldTime,
        processingStartedAt: oldTime,
        updatedAt: oldTime,
      },
    });
    const failedJobRef = recQueue.seedJob(failedJobId, 'failed');

    const healId = track(`${RUN_TAG}-rec-heal`);
    await prisma.gitHubWebhookDelivery.create({
      data: {
        deliveryId: healId,
        event: 'ping',
        status: 'RECEIVED',
        queuedAt: null,
        processingStartedAt: null,
        updatedAt: oldTime,
      },
    });
    recQueue.seedJob(healId, 'delayed');

    const recSummary = await reconcileWebhookDeliveries({
      queue: recQueue,
      batchSize: 50,
    });
    assert.ok(recSummary.leftWaiting >= 1);
    assert.ok(recSummary.leftActive >= 1);
    assert.ok(recSummary.markedFailedMissing >= 1);
    assert.ok(recSummary.markedFailedFromFailedJob >= 1);
    assert.ok(recSummary.healedQueuedAt >= 1);
    assert.strictEqual(failedJobRef.removed, true);

    const [bRow, aRow, mRow, fRow, hRow] = await Promise.all([
      prisma.gitHubWebhookDelivery.findUnique({ where: { deliveryId: backlogId } }),
      prisma.gitHubWebhookDelivery.findUnique({ where: { deliveryId: activeId } }),
      prisma.gitHubWebhookDelivery.findUnique({ where: { deliveryId: missingId } }),
      prisma.gitHubWebhookDelivery.findUnique({ where: { deliveryId: failedJobId } }),
      prisma.gitHubWebhookDelivery.findUnique({ where: { deliveryId: healId } }),
    ]);
    assert.strictEqual(bRow.status, 'RECEIVED');
    assert.strictEqual(aRow.status, 'RECEIVED');
    assert.strictEqual(mRow.status, 'FAILED');
    assert.strictEqual(fRow.status, 'FAILED');
    assert.strictEqual(hRow.status, 'RECEIVED');
    assert.ok(hRow.queuedAt instanceof Date);
    console.log('PASS 11: Reconciliation preserves backlog/active, heals queuedAt, cleans failed, marks missing FAILED');

    console.log('\nALL DAY 10 STAGE 3 WEBHOOK QUEUE TESTS PASSED!');
  } finally {
    env.githubWebhookSecret = originalSecret;
    env.enableWebhookQueue = originalQueueFlag;
    await new Promise((resolve) => server.close(resolve));
    if (createdDeliveryIds.length > 0) {
      await prisma.gitHubWebhookDelivery
        .deleteMany({ where: { deliveryId: { in: createdDeliveryIds } } })
        .catch(() => {});
    }
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
