const { Queue } = require('bullmq');
const { createRedisClient, disconnectClient } = require('../config/redis');

const WEBHOOK_QUEUE_NAME = 'github-webhooks';

const DEFAULT_WEBHOOK_JOB_OPTIONS = {
  attempts: 5,
  backoff: {
    type: 'exponential',
    delay: 2000,
  },
  removeOnComplete: true,
  removeOnFail: false,
};

let webhookQueue = null;
let queueConnection = null;

/**
 * Get or create the BullMQ Queue instance for GitHub webhooks.
 * Lazily connects only when invoked.
 * @returns {Queue}
 */
function getWebhookQueue() {
  if (!webhookQueue) {
    queueConnection = createRedisClient({
      maxRetriesPerRequest: null,
    });
    webhookQueue = new Queue(WEBHOOK_QUEUE_NAME, {
      connection: queueConnection,
      defaultJobOptions: DEFAULT_WEBHOOK_JOB_OPTIONS,
    });
  }
  return webhookQueue;
}

/**
 * Gracefully close the BullMQ webhook queue and its Redis connection.
 */
async function closeWebhookQueue() {
  const queue = webhookQueue;
  const conn = queueConnection;
  webhookQueue = null;
  queueConnection = null;

  if (queue) {
    try {
      await queue.close();
    } catch {
      // Ignore close errors during shutdown
    }
  }
  if (conn) {
    await disconnectClient(conn);
  }
}

module.exports = {
  WEBHOOK_QUEUE_NAME,
  DEFAULT_WEBHOOK_JOB_OPTIONS,
  getWebhookQueue,
  closeWebhookQueue,
};
