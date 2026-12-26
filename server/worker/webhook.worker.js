const { Worker } = require('bullmq');
const env = require('../src/config/env');
const { prisma } = require('../src/config/prisma');
const { createRedisClient, disconnectClient } = require('../src/config/redis');
const {
  WEBHOOK_QUEUE_NAME,
  getWebhookQueue,
  closeWebhookQueue,
} = require('../src/queues/webhook.queue');
const { processWebhookJob } = require('./webhookProcessor');
const { reconcileWebhookDeliveries } = require('./reconcileWebhooks');

const RECONCILE_INTERVAL_MS = 60 * 1000;

let workerInstance = null;
let workerConnection = null;
let reconcileTimer = null;
let isReconciling = false;

async function startWebhookWorker() {
  if (!env.enableWebhookQueue) {
    console.log('[webhook-worker] ENABLE_WEBHOOK_QUEUE is false; worker not started.');
    return null;
  }

  env.validateDatabaseUrl();
  env.validateRedisConfig();

  if (workerInstance) {
    return workerInstance;
  }

  workerConnection = createRedisClient({ maxRetriesPerRequest: null });
  const queue = getWebhookQueue();

  workerInstance = new Worker(
    WEBHOOK_QUEUE_NAME,
    async (job) => processWebhookJob(job),
    {
      connection: workerConnection,
      concurrency: 5,
    }
  );

  workerInstance.on('error', (err) => {
    console.error(`[webhook-worker] Worker error: ${err?.message || 'Unknown error'}`);
  });

  workerInstance.on('failed', (job, err) => {
    const id = job?.data?.deliveryId || job?.id || 'unknown';
    console.error(
      `[webhook-worker] Delivery ${id} attempt failed: ${err?.message || 'Unknown error'}`
    );
  });

  reconcileTimer = setInterval(async () => {
    if (isReconciling) {
      return;
    }
    isReconciling = true;
    try {
      await reconcileWebhookDeliveries({ queue });
    } catch (err) {
      console.error(`[webhook-worker] Reconciliation error: ${err?.message || 'Unknown error'}`);
    } finally {
      isReconciling = false;
    }
  }, RECONCILE_INTERVAL_MS);

  if (typeof reconcileTimer.unref === 'function') {
    reconcileTimer.unref();
  }

  console.log(`[webhook-worker] Listening on queue "${WEBHOOK_QUEUE_NAME}".`);
  return workerInstance;
}

async function stopWebhookWorker() {
  if (reconcileTimer) {
    clearInterval(reconcileTimer);
    reconcileTimer = null;
  }

  const worker = workerInstance;
  const conn = workerConnection;
  workerInstance = null;
  workerConnection = null;

  if (worker) {
    try {
      await worker.close();
    } catch {
      // Ignore close errors during shutdown
    }
  }

  await closeWebhookQueue();
  if (conn) {
    await disconnectClient(conn);
  }
}

async function handleShutdown(signal) {
  console.log(`[webhook-worker] Received ${signal}. Shutting down gracefully...`);
  try {
    await stopWebhookWorker();
  } finally {
    await prisma.$disconnect().catch(() => {});
    process.exit(0);
  }
}

if (require.main === module) {
  startWebhookWorker().catch((err) => {
    console.error(`[webhook-worker] Startup failed: ${err?.message || 'Unknown error'}`);
    process.exit(1);
  });

  process.on('SIGINT', () => handleShutdown('SIGINT'));
  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
}

module.exports = {
  RECONCILE_INTERVAL_MS,
  startWebhookWorker,
  stopWebhookWorker,
};
