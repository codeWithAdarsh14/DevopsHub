const { UnrecoverableError } = require('bullmq');
const AppError = require('../src/utils/appError');
const {
  STALE_RECEIVED_LEASE_MS,
  LEASE_HEARTBEAT_INTERVAL_MS,
  acquireWorkerLease,
  renewWorkerLease,
  releaseWorkerLease,
  markWorkerDeliveryFailed,
  executeClaimedDelivery,
} = require('../src/modules/github/webhook.service');

function isPermanentWebhookError(error) {
  return (
    error instanceof AppError &&
    error.statusCode >= 400 &&
    error.statusCode < 500 &&
    error.statusCode !== 409 &&
    error.statusCode !== 429
  );
}

/**
 * Process a single BullMQ GitHub webhook job using PostgreSQL execution leases,
 * heartbeat renewal, and exact lease fencing inside the domain transaction.
 */
async function processWebhookJob(job, options = {}) {
  const {
    receivedLeaseMs = STALE_RECEIVED_LEASE_MS,
    heartbeatIntervalMs = LEASE_HEARTBEAT_INTERVAL_MS,
    beforeTransaction = null,
    executeDeliveryFn = executeClaimedDelivery,
    acquireLeaseFn = acquireWorkerLease,
    renewLeaseFn = renewWorkerLease,
    releaseLeaseFn = releaseWorkerLease,
    markFailedFn = markWorkerDeliveryFailed,
  } = options;

  const { deliveryRecordId, deliveryId, event, action, payload } =
    job?.data || {};

  if (!deliveryRecordId || !deliveryId || !event) {
    throw new UnrecoverableError('Malformed webhook job payload.');
  }

  const lease = await acquireLeaseFn({
    deliveryRecordId,
    receivedLeaseMs,
  });

  if (!lease.acquired) {
    if (lease.status === 'PROCESSED') {
      return {
        skipped: true,
        reason: 'already_processed',
        deliveryId,
      };
    }
    throw new Error('Webhook delivery lease is currently held by another worker.');
  }

  let currentLeaseTimestamp = lease.leaseTimestamp;
  let leaseLost = false;
  let heartbeatStopped = false;
  let inFlightHeartbeat = null;
  let heartbeatTimer = null;

  const runHeartbeat = () => {
    if (heartbeatStopped || leaseLost || inFlightHeartbeat) {
      return;
    }

    inFlightHeartbeat = (async () => {
      try {
        const result = await renewLeaseFn({
          deliveryRecordId,
          leaseTimestamp: currentLeaseTimestamp,
        });
        if (result.renewed) {
          currentLeaseTimestamp = result.leaseTimestamp;
        } else {
          leaseLost = true;
          heartbeatStopped = true;
        }
      } catch {
        // Keep the current leaseTimestamp on transient DB blip; next beat retries.
      } finally {
        inFlightHeartbeat = null;
      }
    })();
  };

  if (heartbeatIntervalMs > 0) {
    heartbeatTimer = setInterval(runHeartbeat, heartbeatIntervalMs);
    if (typeof heartbeatTimer.unref === 'function') {
      heartbeatTimer.unref();
    }
  }

  const stopAndAwaitHeartbeat = async () => {
    heartbeatStopped = true;
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (inFlightHeartbeat) {
      await inFlightHeartbeat;
    }
  };

  const maxAttempts = Number(job?.opts?.attempts) || 1;
  const currentAttemptNumber = (Number(job?.attemptsMade) || 0) + 1;
  const isFinalAttempt = currentAttemptNumber >= maxAttempts;

  try {
    if (typeof beforeTransaction === 'function') {
      await beforeTransaction({
        deliveryRecordId,
        getLeaseTimestamp: () => currentLeaseTimestamp,
        triggerHeartbeat: () => {
          runHeartbeat();
          return inFlightHeartbeat;
        },
      });
    }

    // Stop the heartbeat timer and await any in-flight renewal BEFORE entering the DB transaction.
    await stopAndAwaitHeartbeat();

    if (leaseLost) {
      throw new Error('Webhook delivery lease lost before domain transaction.');
    }

    const outcome = await executeDeliveryFn({
      deliveryRecordId,
      leaseTimestamp: currentLeaseTimestamp,
      event,
      action,
      payload,
    });

    return {
      skipped: false,
      deliveryId,
      status: 'PROCESSED',
      outcome,
    };
  } catch (error) {
    await stopAndAwaitHeartbeat();

    if (!leaseLost) {
      const permanent = isPermanentWebhookError(error);
      if (permanent || isFinalAttempt) {
        await markFailedFn({
          deliveryRecordId,
          leaseTimestamp: currentLeaseTimestamp,
        }).catch(() => {});
        if (permanent) {
          throw new UnrecoverableError(error.message);
        }
      } else {
        // Transient error with retries left: release lease safely so BullMQ retry can run immediately.
        await releaseLeaseFn({
          deliveryRecordId,
          leaseTimestamp: currentLeaseTimestamp,
        }).catch(() => {});
      }
    }

    throw error;
  }
}

module.exports = {
  isPermanentWebhookError,
  processWebhookJob,
};
