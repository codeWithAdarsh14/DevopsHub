const crypto = require('crypto');
const env = require('../../config/env');
const { prisma } = require('../../config/prisma');
const { invalidateInstallationToken } = require('../../config/github');
const AppError = require('../../utils/appError');
const { parsePositiveIntString } = require('./github.validation');

const SIGNATURE_PREFIX = 'sha256=';
const HEX_64_REGEX = /^[0-9a-f]{64}$/i;
const VALID_REPOSITORY_SELECTIONS = new Set(['all', 'selected']);
const STALE_RECEIVED_LEASE_MS = 2 * 60 * 1000; // 2 minutes

function verifyWebhookSignature(rawBody, signatureHeader, secret = env.githubWebhookSecret) {
  if (!secret || typeof secret !== 'string') {
    throw new AppError('GitHub webhook secret is not configured.', 500);
  }
  if (!Buffer.isBuffer(rawBody)) {
    throw new AppError('Invalid webhook payload body.', 400);
  }
  if (
    typeof signatureHeader !== 'string' ||
    !signatureHeader.startsWith(SIGNATURE_PREFIX)
  ) {
    throw new AppError('Invalid webhook signature.', 401);
  }

  const providedHex = signatureHeader.slice(SIGNATURE_PREFIX.length);
  if (!HEX_64_REGEX.test(providedHex)) {
    throw new AppError('Invalid webhook signature.', 401);
  }

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');

  const bufProvided = Buffer.from(providedHex, 'hex');
  const bufExpected = Buffer.from(expectedHex, 'hex');

  if (
    bufProvided.length !== bufExpected.length ||
    !crypto.timingSafeEqual(bufProvided, bufExpected)
  ) {
    throw new AppError('Invalid webhook signature.', 401);
  }

  return true;
}

function parseOptionalPositiveBigInt(rawValue) {
  const str = parsePositiveIntString(rawValue);
  return str ? BigInt(str) : null;
}

async function claimDelivery({
  deliveryId,
  event,
  action,
  installationId,
  repositoryId,
  receivedLeaseMs = STALE_RECEIVED_LEASE_MS,
}) {
  const leaseTimestamp = new Date();

  try {
    const created = await prisma.gitHubWebhookDelivery.create({
      data: {
        deliveryId,
        event,
        action,
        installationId,
        repositoryId,
        status: 'RECEIVED',
        updatedAt: leaseTimestamp,
      },
      select: { id: true, status: true, updatedAt: true },
    });
    return {
      shouldProcess: true,
      deliveryRecordId: created.id,
      leaseTimestamp: created.updatedAt,
      duplicateStatus: null,
    };
  } catch (error) {
    if (error?.code !== 'P2002') {
      throw error;
    }

    const existing = await prisma.gitHubWebhookDelivery.findUnique({
      where: { deliveryId },
      select: { id: true, event: true, action: true, status: true, updatedAt: true },
    });

    if (!existing) {
      throw error;
    }

    if (existing.event !== event || (existing.action ?? null) !== (action ?? null)) {
      throw new AppError(
        'Webhook delivery ID does not match the original event or action.',
        409
      );
    }

    if (existing.status === 'FAILED') {
      const reclaimed = await prisma.gitHubWebhookDelivery.updateMany({
        where: { id: existing.id, status: 'FAILED' },
        data: {
          status: 'RECEIVED',
          action,
          installationId,
          repositoryId,
          updatedAt: leaseTimestamp,
        },
      });
      if (reclaimed.count === 1) {
        return {
          shouldProcess: true,
          deliveryRecordId: existing.id,
          leaseTimestamp,
          duplicateStatus: null,
        };
      }
    }

    if (existing.status === 'RECEIVED') {
      const staleCutoff = new Date(Date.now() - receivedLeaseMs);
      if (existing.updatedAt <= staleCutoff) {
        // Atomic lease-expiry reclaim ensures only one worker recovers a stuck RECEIVED delivery.
        const reclaimed = await prisma.gitHubWebhookDelivery.updateMany({
          where: {
            id: existing.id,
            status: 'RECEIVED',
            updatedAt: { lte: staleCutoff },
          },
          data: {
            status: 'RECEIVED',
            action,
            installationId,
            repositoryId,
            updatedAt: leaseTimestamp,
          },
        });
        if (reclaimed.count === 1) {
          return {
            shouldProcess: true,
            deliveryRecordId: existing.id,
            leaseTimestamp,
            duplicateStatus: null,
          };
        }
      }
    }

    return {
      shouldProcess: false,
      deliveryRecordId: existing.id,
      leaseTimestamp: null,
      duplicateStatus: existing.status,
    };
  }
}

async function dispatchInstallationEvent(action, payload, tx) {
  const installationId = parseOptionalPositiveBigInt(payload?.installation?.id);
  if (!installationId) {
    throw new AppError('Invalid or missing installation ID in webhook payload.', 400);
  }

  const existing = await tx.gitHubInstallation.findUnique({
    where: { installationId },
    select: { id: true },
  });

  // Never create or transfer DevOpsHub users from webhook payloads.
  if (!existing) {
    return { handled: false, reason: 'installation_not_registered', invalidateInstallationId: null };
  }

  if (action === 'created') {
    const data = {
      removedAt: null,
      suspendedAt: null,
    };
    const accountId = parseOptionalPositiveBigInt(payload?.installation?.account?.id);
    if (accountId) data.accountId = accountId;
    if (typeof payload?.installation?.account?.login === 'string') {
      data.accountLogin = payload.installation.account.login.trim();
    }
    if (typeof payload?.installation?.account?.type === 'string') {
      data.accountType = payload.installation.account.type.trim();
    }
    if (VALID_REPOSITORY_SELECTIONS.has(payload?.installation?.repository_selection)) {
      data.repositorySelection = payload.installation.repository_selection;
    }
    await tx.gitHubInstallation.update({
      where: { id: existing.id },
      data,
    });
    return { handled: true, action, invalidateInstallationId: null };
  }

  if (action === 'deleted') {
    await tx.gitHubInstallation.update({
      where: { id: existing.id },
      data: { removedAt: new Date() },
    });
    return { handled: true, action, invalidateInstallationId: String(installationId) };
  }

  if (action === 'suspend') {
    await tx.gitHubInstallation.update({
      where: { id: existing.id },
      data: { suspendedAt: new Date() },
    });
    return { handled: true, action, invalidateInstallationId: String(installationId) };
  }

  if (action === 'unsuspend') {
    await tx.gitHubInstallation.update({
      where: { id: existing.id },
      data: { suspendedAt: null },
    });
    return { handled: true, action, invalidateInstallationId: null };
  }

  return { handled: false, reason: 'unsupported_action', invalidateInstallationId: null };
}

async function dispatchInstallationRepositoriesEvent(action, payload, tx) {
  const installationId = parseOptionalPositiveBigInt(payload?.installation?.id);
  if (!installationId) {
    throw new AppError('Invalid or missing installation ID in webhook payload.', 400);
  }

  const existing = await tx.gitHubInstallation.findUnique({
    where: { installationId },
    select: { id: true },
  });

  if (!existing) {
    return { handled: false, reason: 'installation_not_registered', invalidateInstallationId: null };
  }

  if (action === 'added') {
    if (VALID_REPOSITORY_SELECTIONS.has(payload?.repository_selection)) {
      await tx.gitHubInstallation.update({
        where: { id: existing.id },
        data: { repositorySelection: payload.repository_selection },
      });
    }
    return { handled: true, action, invalidateInstallationId: null };
  }

  if (action === 'removed') {
    const removedRepos = Array.isArray(payload?.repositories_removed)
      ? payload.repositories_removed
      : [];

    const repoIds = removedRepos
      .map((r) => parseOptionalPositiveBigInt(r?.id))
      .filter((id) => id !== null);

    if (repoIds.length > 0) {
      // Strictly scoped to this installationId so one installation cannot unlink another's projects.
      await tx.project.updateMany({
        where: {
          installationId: existing.id,
          githubRepoId: { in: repoIds },
        },
        data: {
          installationId: null,
          githubRepoId: null,
          repoFullName: null,
          isPrivate: null,
          htmlUrl: null,
          syncedAt: null,
        },
      });
    }

    return {
      handled: true,
      action,
      unlinkedRepoIdsCount: repoIds.length,
      invalidateInstallationId: null,
    };
  }

  return { handled: false, reason: 'unsupported_action', invalidateInstallationId: null };
}

async function processWebhook({
  rawBody,
  signatureHeader,
  deliveryId,
  event,
  receivedLeaseMs = STALE_RECEIVED_LEASE_MS,
}) {
  // 1. Verify HMAC-SHA256 signature BEFORE JSON parsing or any database writes.
  verifyWebhookSignature(rawBody, signatureHeader);

  // 2. Validate required delivery headers.
  const normalizedDeliveryId =
    typeof deliveryId === 'string' ? deliveryId.trim() : '';
  const normalizedEvent = typeof event === 'string' ? event.trim() : '';
  if (!normalizedDeliveryId || !normalizedEvent) {
    throw new AppError(
      'Missing required X-GitHub-Delivery or X-GitHub-Event header.',
      400
    );
  }

  // 3. Parse JSON payload safely.
  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new AppError('Invalid JSON webhook payload.', 400);
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppError('Invalid webhook payload object.', 400);
  }

  const action =
    typeof payload.action === 'string' ? payload.action.trim() : null;
  const installationId = parseOptionalPositiveBigInt(payload?.installation?.id);
  const repositoryId = parseOptionalPositiveBigInt(payload?.repository?.id);

  // 4. Claim delivery idempotently.
  const claim = await claimDelivery({
    deliveryId: normalizedDeliveryId,
    event: normalizedEvent,
    action,
    installationId,
    repositoryId,
    receivedLeaseMs,
  });

  if (!claim.shouldProcess) {
    return {
      duplicate: true,
      deliveryId: normalizedDeliveryId,
      status: claim.duplicateStatus,
    };
  }

  // 5. Fence on lease ownership, dispatch event, and mark PROCESSED atomically.
  try {
    const { outcome, invalidateInstallationId } = await prisma.$transaction(
      async (tx) => {
        // Acquire row lock and verify this worker still owns the active lease.
        const fenced = await tx.gitHubWebhookDelivery.updateMany({
          where: {
            id: claim.deliveryRecordId,
            status: 'RECEIVED',
            updatedAt: claim.leaseTimestamp,
          },
          data: {
            status: 'PROCESSED',
            processedAt: new Date(),
          },
        });

        if (fenced.count !== 1) {
          throw new AppError(
            'Webhook delivery lease lost or already processed.',
            409
          );
        }

        let dispatchResult;
        if (normalizedEvent === 'installation') {
          dispatchResult = await dispatchInstallationEvent(action, payload, tx);
        } else if (normalizedEvent === 'installation_repositories') {
          dispatchResult = await dispatchInstallationRepositoriesEvent(
            action,
            payload,
            tx
          );
        } else {
          dispatchResult = {
            handled: false,
            reason: 'ignored_event',
            invalidateInstallationId: null,
          };
        }

        const { invalidateInstallationId: invId, ...cleanOutcome } = dispatchResult;
        return { outcome: cleanOutcome, invalidateInstallationId: invId };
      }
    );

    if (invalidateInstallationId) {
      invalidateInstallationToken(invalidateInstallationId);
    }

    return {
      duplicate: false,
      deliveryId: normalizedDeliveryId,
      status: 'PROCESSED',
      outcome,
    };
  } catch (error) {
    // Only mark FAILED if this worker still holds the lease; never clobber another worker's state.
    await prisma.gitHubWebhookDelivery
      .updateMany({
        where: {
          id: claim.deliveryRecordId,
          status: 'RECEIVED',
          updatedAt: claim.leaseTimestamp,
        },
        data: { status: 'FAILED' },
      })
      .catch(() => {});
    throw error;
  }
}

module.exports = {
  STALE_RECEIVED_LEASE_MS,
  verifyWebhookSignature,
  claimDelivery,
  processWebhook,
};
