const { prisma } = require('../src/config/prisma');
const {
  STALE_RECEIVED_LEASE_MS,
  ENQUEUE_GRACE_MS,
  QUEUE_MISSING_CHECK_GRACE_MS,
  removeQueueJobSafely,
} = require('../src/modules/github/webhook.service');

const WAITING_QUEUE_STATES = new Set([
  'waiting',
  'delayed',
  'prioritized',
  'waiting-children',
]);

/**
 * Bounded, queue-state-aware reconciliation for stuck or unconfirmed RECEIVED
 * GitHubWebhookDelivery records. Never marks legitimate backlog or active jobs FAILED.
 */
async function reconcileWebhookDeliveries({
  queue,
  batchSize = 50,
  enqueueGraceMs = ENQUEUE_GRACE_MS,
  queueMissingCheckGraceMs = QUEUE_MISSING_CHECK_GRACE_MS,
  staleLeaseMs = STALE_RECEIVED_LEASE_MS,
  now = new Date(),
} = {}) {
  const summary = {
    checked: 0,
    healedQueuedAt: 0,
    leftWaiting: 0,
    leftActive: 0,
    markedFailedMissing: 0,
    markedFailedFromFailedJob: 0,
    markedFailedFromCompletedJob: 0,
    redisUnavailable: false,
  };

  if (!queue) {
    summary.redisUnavailable = true;
    return summary;
  }

  const enqueueCutoff = new Date(now.getTime() - enqueueGraceMs);
  const queueMissingCutoff = new Date(now.getTime() - queueMissingCheckGraceMs);
  const staleLeaseCutoff = new Date(now.getTime() - staleLeaseMs);

  const candidates = await prisma.gitHubWebhookDelivery.findMany({
    where: {
      status: 'RECEIVED',
      OR: [
        { queuedAt: null, updatedAt: { lte: enqueueCutoff } },
        {
          queuedAt: { not: null, lte: queueMissingCutoff },
          processingStartedAt: null,
        },
        {
          processingStartedAt: { not: null },
          updatedAt: { lte: staleLeaseCutoff },
        },
      ],
    },
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    take: batchSize,
    select: {
      id: true,
      deliveryId: true,
      queuedAt: true,
      processingStartedAt: true,
      updatedAt: true,
    },
  });

  for (const row of candidates) {
    summary.checked += 1;

    let job;
    let state = null;
    try {
      job = await queue.getJob(row.deliveryId);
      state = job ? await job.getState() : null;
    } catch {
      summary.redisUnavailable = true;
      break;
    }

    if (job && WAITING_QUEUE_STATES.has(state)) {
      if (row.queuedAt === null) {
        const healed = await prisma.gitHubWebhookDelivery.updateMany({
          where: {
            id: row.id,
            status: 'RECEIVED',
            queuedAt: null,
          },
          data: { queuedAt: now },
        });
        if (healed.count === 1) {
          summary.healedQueuedAt += 1;
        }
      } else {
        summary.leftWaiting += 1;
      }
      continue;
    }

    if (job && state === 'active') {
      summary.leftActive += 1;
      continue;
    }

    if (job && state === 'completed') {
      const refreshed = await prisma.gitHubWebhookDelivery.findUnique({
        where: { id: row.id },
        select: { status: true },
      });
      if (refreshed?.status === 'PROCESSED') {
        continue;
      }
      await removeQueueJobSafely(job);
      const updated = await prisma.gitHubWebhookDelivery.updateMany({
        where: {
          id: row.id,
          status: 'RECEIVED',
          updatedAt: row.updatedAt,
        },
        data: {
          status: 'FAILED',
          queuedAt: null,
          processingStartedAt: null,
          updatedAt: now,
        },
      });
      if (updated.count === 1) {
        summary.markedFailedFromCompletedJob += 1;
      }
      continue;
    }

    if (job && state === 'failed') {
      await removeQueueJobSafely(job);
      const updated = await prisma.gitHubWebhookDelivery.updateMany({
        where: {
          id: row.id,
          status: 'RECEIVED',
          updatedAt: row.updatedAt,
        },
        data: {
          status: 'FAILED',
          queuedAt: null,
          processingStartedAt: null,
          updatedAt: now,
        },
      });
      if (updated.count === 1) {
        summary.markedFailedFromFailedJob += 1;
      }
      continue;
    }

    // Missing job in Redis: transition to recoverable FAILED state.
    // If Redis lost a job after HTTP 202, manual GitHub redelivery is required.
    const updated = await prisma.gitHubWebhookDelivery.updateMany({
      where: {
        id: row.id,
        status: 'RECEIVED',
        updatedAt: row.updatedAt,
      },
      data: {
        status: 'FAILED',
        queuedAt: null,
        processingStartedAt: null,
        updatedAt: now,
      },
    });
    if (updated.count === 1) {
      summary.markedFailedMissing += 1;
    }
  }

  return summary;
}

module.exports = {
  WAITING_QUEUE_STATES,
  reconcileWebhookDeliveries,
};
