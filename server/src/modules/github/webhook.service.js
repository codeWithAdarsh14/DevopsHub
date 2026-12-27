const crypto = require('crypto');
const env = require('../../config/env');
const { prisma } = require('../../config/prisma');
const { invalidateInstallationToken } = require('../../config/github');
const { publishExecutionUpdated } = require('../../config/realtime');
const {
  ensureAutoIncidentInTx,
  emitIncidentAndNotifications,
} = require('../incidents/incident.service');
const AppError = require('../../utils/appError');
const { parsePositiveIntString } = require('./github.validation');

const SIGNATURE_PREFIX = 'sha256=';
const HEX_64_REGEX = /^[0-9a-f]{64}$/i;
const VALID_REPOSITORY_SELECTIONS = new Set(['all', 'selected']);
const STALE_RECEIVED_LEASE_MS = 2 * 60 * 1000; // 2 minutes
const ENQUEUE_GRACE_MS = 30 * 1000; // 30 seconds
const QUEUE_MISSING_CHECK_GRACE_MS = 60 * 1000; // 60 seconds
const LEASE_HEARTBEAT_INTERVAL_MS = 30 * 1000; // 30 seconds
const ACTIVE_QUEUE_STATES = new Set([
  'waiting',
  'delayed',
  'prioritized',
  'waiting-children',
  'active',
]);
const SUPPORTED_WORKFLOW_RUN_ACTIONS = new Set([
  'requested',
  'in_progress',
  'completed',
]);
const QUEUED_GH_STATUSES = new Set([
  'queued',
  'waiting',
  'pending',
  'requested',
]);
const FAILURE_CONCLUSIONS = new Set([
  'failure',
  'timed_out',
  'startup_failure',
  'action_required',
]);
const CANCELLED_CONCLUSIONS = new Set(['cancelled', 'skipped', 'stale']);
const TERMINAL_EXECUTION_STATUSES = new Set([
  'SUCCESS',
  'FAILURE',
  'CANCELLED',
]);

function mapWorkflowRunStatus(ghStatus, rawConclusion) {
  const status =
    typeof ghStatus === 'string' ? ghStatus.trim().toLowerCase() : '';
  const conclusion =
    typeof rawConclusion === 'string'
      ? rawConclusion.trim().toLowerCase()
      : null;

  if (QUEUED_GH_STATUSES.has(status) && conclusion === null) {
    return 'QUEUED';
  }
  if (status === 'in_progress' && conclusion === null) {
    return 'IN_PROGRESS';
  }
  if (status === 'completed') {
    if (conclusion === 'success') {
      return 'SUCCESS';
    }
    if (FAILURE_CONCLUSIONS.has(conclusion)) {
      return 'FAILURE';
    }
    if (CANCELLED_CONCLUSIONS.has(conclusion)) {
      return 'CANCELLED';
    }
    if (conclusion !== null) {
      return 'FAILURE';
    }
  }
  return null;
}

function parseOptionalTimestamp(rawValue) {
  if (typeof rawValue !== 'string' || !rawValue.trim()) {
    return null;
  }
  const ms = Date.parse(rawValue);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

function parsePositiveAttempt(rawAttempt) {
  const parsed = Number(rawAttempt);
  if (Number.isInteger(parsed) && parsed >= 1) {
    return parsed;
  }
  return 1;
}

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

async function dispatchWorkflowRunEvent(action, payload, tx) {
  if (!SUPPORTED_WORKFLOW_RUN_ACTIONS.has(action)) {
    return { handled: false, reason: 'unsupported_action', invalidateInstallationId: null };
  }

  const installationExtId = parseOptionalPositiveBigInt(payload?.installation?.id);
  const repositoryExtId = parseOptionalPositiveBigInt(payload?.repository?.id);
  const workflowRun = payload?.workflow_run;
  const runExtId = parseOptionalPositiveBigInt(workflowRun?.id);
  const workflowExtId = parseOptionalPositiveBigInt(workflowRun?.workflow_id);

  if (!installationExtId || !repositoryExtId || !runExtId || !workflowExtId) {
    throw new AppError(
      'Invalid or missing workflow_run identifiers in webhook payload.',
      400
    );
  }

  const rawConclusion =
    typeof workflowRun.conclusion === 'string' && workflowRun.conclusion.trim()
      ? workflowRun.conclusion.trim()
      : null;

  const incomingStatus = mapWorkflowRunStatus(workflowRun.status, rawConclusion);
  if (!incomingStatus) {
    return { handled: false, reason: 'unrecognized_status', invalidateInstallationId: null };
  }

  // Initial lookup to obtain projectId so we can lock strictly in order:
  // GitHubWebhookDelivery (already locked) -> Project -> GitHubInstallation -> PipelineExecution
  const pipelineHint = await tx.pipeline.findUnique({
    where: { githubWorkflowId: workflowExtId },
    select: { id: true, projectId: true },
  });

  if (!pipelineHint) {
    return { handled: false, reason: 'pipeline_not_found', invalidateInstallationId: null };
  }

  const lockedProjects = await tx.$queryRaw`
    SELECT "id", "installationId", "githubRepoId"
    FROM "Project"
    WHERE "id" = ${pipelineHint.projectId}::uuid
    FOR UPDATE
  `;
  const lockedProject = lockedProjects?.[0];
  if (
    !lockedProject ||
    !lockedProject.installationId ||
    lockedProject.githubRepoId !== repositoryExtId
  ) {
    return { handled: false, reason: 'repository_mismatch', invalidateInstallationId: null };
  }

  const lockedInstallations = await tx.$queryRaw`
    SELECT "id", "installationId", "suspendedAt", "removedAt"
    FROM "GitHubInstallation"
    WHERE "id" = ${lockedProject.installationId}::uuid
    FOR UPDATE
  `;
  const lockedInstallation = lockedInstallations?.[0];
  if (
    !lockedInstallation ||
    lockedInstallation.installationId !== installationExtId ||
    lockedInstallation.removedAt !== null ||
    lockedInstallation.suspendedAt !== null
  ) {
    return { handled: false, reason: 'installation_invalid', invalidateInstallationId: null };
  }

  const pipeline = await tx.pipeline.findUnique({
    where: { id: pipelineHint.id },
    select: { id: true, projectId: true, isActive: true, githubWorkflowId: true },
  });
  if (
    !pipeline ||
    !pipeline.isActive ||
    pipeline.projectId !== lockedProject.id ||
    pipeline.githubWorkflowId !== workflowExtId
  ) {
    return { handled: false, reason: 'pipeline_inactive', invalidateInstallationId: null };
  }

  const isTerminal = TERMINAL_EXECUTION_STATUSES.has(incomingStatus);
  const runNumber =
    Number.isInteger(Number(workflowRun.run_number)) &&
    Number(workflowRun.run_number) > 0
      ? Number(workflowRun.run_number)
      : null;
  const runAttempt = parsePositiveAttempt(workflowRun.run_attempt);
  const branch =
    typeof workflowRun.head_branch === 'string' && workflowRun.head_branch.trim()
      ? workflowRun.head_branch.trim()
      : null;
  const commitSha =
    typeof workflowRun.head_sha === 'string' && workflowRun.head_sha.trim()
      ? workflowRun.head_sha.trim()
      : null;
  const triggerEvent =
    typeof workflowRun.event === 'string' && workflowRun.event.trim()
      ? workflowRun.event.trim()
      : null;
  const htmlUrl =
    typeof workflowRun.html_url === 'string' && workflowRun.html_url.trim()
      ? workflowRun.html_url.trim()
      : null;

  // Never substitute created_at for actual start time.
  const startedAt = parseOptionalTimestamp(workflowRun.run_started_at);
  const completedAt = isTerminal
    ? parseOptionalTimestamp(workflowRun.completed_at) ||
      parseOptionalTimestamp(workflowRun.updated_at)
    : null;

  // Atomic insert avoids P2002 aborting the PostgreSQL transaction under concurrent
  // workflow_run deliveries with distinct deliveryIds.
  const insertedRows = await tx.$queryRaw`
    INSERT INTO "PipelineExecution" (
      "id", "pipelineId", "provider", "githubRunId", "runNumber", "runAttempt",
      "status", "conclusion", "branch", "commitSha", "triggerEvent", "htmlUrl",
      "startedAt", "completedAt", "createdAt", "updatedAt"
    )
    VALUES (
      gen_random_uuid(),
      ${pipeline.id}::uuid,
      'GITHUB_ACTIONS'::"ExecutionProvider",
      ${runExtId},
      ${runNumber},
      ${runAttempt},
      ${incomingStatus}::"ExecutionStatus",
      ${rawConclusion},
      ${branch},
      ${commitSha},
      ${triggerEvent},
      ${htmlUrl},
      ${startedAt},
      ${completedAt},
      NOW(),
      NOW()
    )
    ON CONFLICT ("githubRunId") DO NOTHING
    RETURNING "id", "pipelineId", "status", "conclusion", "runNumber", "runAttempt",
              "branch", "startedAt", "completedAt", "updatedAt"
  `;

  if (insertedRows && insertedRows.length === 1) {
    let autoIncidentResult = null;
    if (incomingStatus === 'FAILURE') {
      autoIncidentResult = await ensureAutoIncidentInTx(tx, {
        projectId: lockedProject.id,
        executionId: insertedRows[0].id,
        source: 'PIPELINE_FAILURE',
        severity: 'HIGH',
        title: `Pipeline execution failed (run #${runNumber ?? insertedRows[0].id.slice(0, 8)})`,
        description: rawConclusion
          ? `GitHub Actions workflow completed with conclusion "${rawConclusion}".`
          : 'GitHub Actions workflow execution failed.',
        dedupeKey: `exec:${insertedRows[0].id}:attempt:${runAttempt}:failed`,
      });
    }
    return {
      handled: true,
      action,
      executionAction: 'created',
      status: incomingStatus,
      invalidateInstallationId: null,
      realtimeEvent: {
        projectId: lockedProject.id,
        execution: insertedRows[0],
      },
      autoIncidentResult,
    };
  }

  // Row already existed: lock it before applying monotonic/rerun transition rules.
  const lockedExecs = await tx.$queryRaw`
    SELECT "id", "pipelineId", "runAttempt", "status", "startedAt", "completedAt"
    FROM "PipelineExecution"
    WHERE "githubRunId" = ${runExtId}
    FOR UPDATE
  `;
  const existing = lockedExecs?.[0];
  if (!existing) {
    return { handled: false, reason: 'execution_not_found', invalidateInstallationId: null };
  }

  if (existing.pipelineId !== pipeline.id) {
    return { handled: false, reason: 'pipeline_mismatch', invalidateInstallationId: null };
  }

  if (runAttempt < existing.runAttempt) {
    return { handled: false, reason: 'stale_attempt', invalidateInstallationId: null };
  }

  if (runAttempt > existing.runAttempt) {
    const updatedExec = await tx.pipelineExecution.update({
      where: { id: existing.id },
      data: {
        runNumber,
        runAttempt,
        status: incomingStatus,
        conclusion: rawConclusion,
        branch,
        commitSha,
        triggerEvent,
        htmlUrl,
        startedAt,
        completedAt: isTerminal ? completedAt : null,
      },
      select: {
        id: true,
        pipelineId: true,
        status: true,
        conclusion: true,
        runNumber: true,
        runAttempt: true,
        branch: true,
        startedAt: true,
        completedAt: true,
        updatedAt: true,
      },
    });
    let autoIncidentResult = null;
    if (incomingStatus === 'FAILURE') {
      autoIncidentResult = await ensureAutoIncidentInTx(tx, {
        projectId: lockedProject.id,
        executionId: updatedExec.id,
        source: 'PIPELINE_FAILURE',
        severity: 'HIGH',
        title: `Pipeline execution failed (run #${runNumber ?? updatedExec.id.slice(0, 8)}, attempt ${runAttempt})`,
        description: rawConclusion
          ? `GitHub Actions workflow rerun completed with conclusion "${rawConclusion}".`
          : 'GitHub Actions workflow rerun failed.',
        dedupeKey: `exec:${updatedExec.id}:attempt:${runAttempt}:failed`,
      });
    }
    return {
      handled: true,
      action,
      executionAction: 'rerun_updated',
      status: incomingStatus,
      invalidateInstallationId: null,
      realtimeEvent: {
        projectId: lockedProject.id,
        execution: updatedExec,
      },
      autoIncidentResult,
    };
  }

  // Same runAttempt: enforce monotonic state machine & terminal immutability.
  const existingIsTerminal = TERMINAL_EXECUTION_STATUSES.has(existing.status);
  if (existingIsTerminal) {
    if (existing.status === incomingStatus) {
      return {
        handled: false,
        reason: 'duplicate_terminal_ignored',
        invalidateInstallationId: null,
      };
    }
    return {
      handled: false,
      reason: 'terminal_state_protected',
      invalidateInstallationId: null,
    };
  }

  if (existing.status === 'IN_PROGRESS' && incomingStatus === 'QUEUED') {
    return {
      handled: false,
      reason: 'status_regression_prevented',
      invalidateInstallationId: null,
    };
  }

  const updatedExec = await tx.pipelineExecution.update({
    where: { id: existing.id },
    data: {
      runNumber,
      status: incomingStatus,
      conclusion: rawConclusion,
      branch,
      commitSha,
      triggerEvent,
      htmlUrl,
      startedAt: startedAt || existing.startedAt,
      completedAt: isTerminal ? completedAt : null,
    },
    select: {
      id: true,
      pipelineId: true,
      status: true,
      conclusion: true,
      runNumber: true,
      runAttempt: true,
      branch: true,
      startedAt: true,
      completedAt: true,
      updatedAt: true,
    },
  });

  let autoIncidentResult = null;
  if (incomingStatus === 'FAILURE') {
    autoIncidentResult = await ensureAutoIncidentInTx(tx, {
      projectId: lockedProject.id,
      executionId: updatedExec.id,
      source: 'PIPELINE_FAILURE',
      severity: 'HIGH',
      title: `Pipeline execution failed (run #${runNumber ?? updatedExec.id.slice(0, 8)}, attempt ${runAttempt})`,
      description: rawConclusion
        ? `GitHub Actions workflow completed with conclusion "${rawConclusion}".`
        : 'GitHub Actions workflow execution failed.',
      dedupeKey: `exec:${updatedExec.id}:attempt:${runAttempt}:failed`,
    });
  }

  return {
    handled: true,
    action,
    executionAction: 'updated',
    status: incomingStatus,
    invalidateInstallationId: null,
    realtimeEvent: {
      projectId: lockedProject.id,
      execution: updatedExec,
    },
    autoIncidentResult,
  };
}

function validateAndParseWebhook({ rawBody, signatureHeader, deliveryId, event }) {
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

  return {
    deliveryId: normalizedDeliveryId,
    event: normalizedEvent,
    action,
    installationId,
    repositoryId,
    payload,
  };
}

async function executeClaimedDelivery({
  deliveryRecordId,
  leaseTimestamp,
  event,
  action,
  payload,
  publishExecutionUpdatedFn = publishExecutionUpdated,
}) {
  // Lock order: GitHubWebhookDelivery -> Project -> GitHubInstallation -> PipelineExecution -> Incident
  const { outcome, invalidateInstallationId, realtimeEvent, autoIncidentResult } =
    await prisma.$transaction(
      async (tx) => {
        // Acquire row lock and verify this worker still owns the active lease.
        const fenced = await tx.gitHubWebhookDelivery.updateMany({
          where: {
            id: deliveryRecordId,
            status: 'RECEIVED',
            updatedAt: leaseTimestamp,
          },
          data: {
            status: 'PROCESSED',
            processedAt: new Date(),
            processingStartedAt: null,
          },
        });

        if (fenced.count !== 1) {
          throw new AppError(
            'Webhook delivery lease lost or already processed.',
            409
          );
        }

        let dispatchResult;
        if (event === 'installation') {
          dispatchResult = await dispatchInstallationEvent(action, payload, tx);
        } else if (event === 'installation_repositories') {
          dispatchResult = await dispatchInstallationRepositoriesEvent(
            action,
            payload,
            tx
          );
        } else if (event === 'workflow_run') {
          dispatchResult = await dispatchWorkflowRunEvent(action, payload, tx);
        } else {
          dispatchResult = {
            handled: false,
            reason: 'ignored_event',
            invalidateInstallationId: null,
          };
        }

        const {
          invalidateInstallationId: invId,
          realtimeEvent: rtEvent,
          autoIncidentResult: incRes,
          ...cleanOutcome
        } = dispatchResult;
        return {
          outcome: cleanOutcome,
          invalidateInstallationId: invId,
          realtimeEvent: rtEvent || null,
          autoIncidentResult: incRes || null,
        };
      },
      { maxWait: 10000, timeout: 15000 }
    );

  if (invalidateInstallationId) {
    invalidateInstallationToken(invalidateInstallationId);
  }

  // Publish real-time execution update strictly AFTER transaction commit.
  if (realtimeEvent && typeof publishExecutionUpdatedFn === 'function') {
    await publishExecutionUpdatedFn(realtimeEvent);
  }

  if (autoIncidentResult?.created) {
    await emitIncidentAndNotifications({
      projectId: autoIncidentResult.incident.projectId,
      eventName: 'incident:created',
      incident: autoIncidentResult.incident,
      notifications: autoIncidentResult.notifications,
    });
  }

  return outcome;
}

async function acquireWorkerLease({
  deliveryRecordId,
  receivedLeaseMs = STALE_RECEIVED_LEASE_MS,
  now = new Date(),
}) {
  const staleCutoff = new Date(now.getTime() - receivedLeaseMs);
  const updated = await prisma.gitHubWebhookDelivery.updateMany({
    where: {
      id: deliveryRecordId,
      status: 'RECEIVED',
      OR: [
        { processingStartedAt: null },
        { updatedAt: { lte: staleCutoff } },
      ],
    },
    data: {
      processingStartedAt: now,
      updatedAt: now,
    },
  });

  if (updated.count === 1) {
    return {
      acquired: true,
      leaseTimestamp: now,
      status: 'RECEIVED',
    };
  }

  const existing = await prisma.gitHubWebhookDelivery.findUnique({
    where: { id: deliveryRecordId },
    select: { status: true },
  });

  return {
    acquired: false,
    leaseTimestamp: null,
    status: existing?.status ?? null,
  };
}

async function renewWorkerLease({
  deliveryRecordId,
  leaseTimestamp,
  now = new Date(),
}) {
  const updated = await prisma.gitHubWebhookDelivery.updateMany({
    where: {
      id: deliveryRecordId,
      status: 'RECEIVED',
      processingStartedAt: { not: null },
      updatedAt: leaseTimestamp,
    },
    data: {
      updatedAt: now,
    },
  });

  return updated.count === 1
    ? { renewed: true, leaseTimestamp: now }
    : { renewed: false, leaseTimestamp: null };
}

async function releaseWorkerLease({
  deliveryRecordId,
  leaseTimestamp,
  now = new Date(),
}) {
  const updated = await prisma.gitHubWebhookDelivery.updateMany({
    where: {
      id: deliveryRecordId,
      status: 'RECEIVED',
      updatedAt: leaseTimestamp,
    },
    data: {
      processingStartedAt: null,
      updatedAt: now,
    },
  });
  return updated.count === 1;
}

async function markWorkerDeliveryFailed({
  deliveryRecordId,
  leaseTimestamp,
  now = new Date(),
}) {
  const updated = await prisma.gitHubWebhookDelivery.updateMany({
    where: {
      id: deliveryRecordId,
      status: 'RECEIVED',
      updatedAt: leaseTimestamp,
    },
    data: {
      status: 'FAILED',
      processingStartedAt: null,
      updatedAt: now,
    },
  });
  return updated.count === 1;
}

async function removeQueueJobSafely(job) {
  if (!job || typeof job.remove !== 'function') {
    return;
  }
  try {
    await job.remove();
  } catch {
    // Ignore remove failures for concurrently removed jobs.
  }
}

async function enqueueWebhook({
  rawBody,
  signatureHeader,
  deliveryId,
  event,
  queue,
  enqueueGraceMs = ENQUEUE_GRACE_MS,
}) {
  const parsed = validateAndParseWebhook({
    rawBody,
    signatureHeader,
    deliveryId,
    event,
  });

  if (!queue) {
    throw new AppError('Webhook queue is temporarily unavailable.', 503);
  }

  // Check existing record first so active/queued/processed deliveries are handled cleanly.
  let claim = null;
  const existing = await prisma.gitHubWebhookDelivery.findUnique({
    where: { deliveryId: parsed.deliveryId },
    select: {
      id: true,
      event: true,
      action: true,
      status: true,
      queuedAt: true,
      processingStartedAt: true,
      updatedAt: true,
    },
  });

  if (existing) {
    if (
      existing.event !== parsed.event ||
      (existing.action ?? null) !== (parsed.action ?? null)
    ) {
      throw new AppError(
        'Webhook delivery ID does not match the original event or action.',
        409
      );
    }

    if (existing.status === 'PROCESSED') {
      return {
        httpStatus: 200,
        duplicate: true,
        queued: false,
        deliveryId: parsed.deliveryId,
        status: 'PROCESSED',
      };
    }

    if (existing.status === 'RECEIVED' && existing.queuedAt !== null) {
      return {
        httpStatus: 202,
        duplicate: true,
        queued: true,
        deliveryId: parsed.deliveryId,
        status: 'RECEIVED',
      };
    }

    if (existing.status === 'RECEIVED' && existing.queuedAt === null) {
      // Scenario A: previous enqueue may have succeeded before queuedAt was persisted.
      let existingJob;
      let jobState = null;
      try {
        existingJob = await queue.getJob(parsed.deliveryId);
        jobState = existingJob ? await existingJob.getState() : null;
      } catch {
        throw new AppError('Webhook queue is temporarily unavailable.', 503);
      }

      if (existingJob && ACTIVE_QUEUE_STATES.has(jobState)) {
        await prisma.gitHubWebhookDelivery.updateMany({
          where: {
            id: existing.id,
            status: 'RECEIVED',
            queuedAt: null,
          },
          data: { queuedAt: new Date() },
        });
        return {
          httpStatus: 202,
          duplicate: true,
          queued: true,
          healed: true,
          deliveryId: parsed.deliveryId,
          status: 'RECEIVED',
        };
      }

      if (existingJob && jobState === 'completed') {
        const refreshed = await prisma.gitHubWebhookDelivery.findUnique({
          where: { id: existing.id },
          select: { status: true },
        });
        if (refreshed?.status === 'PROCESSED') {
          return {
            httpStatus: 200,
            duplicate: true,
            queued: false,
            deliveryId: parsed.deliveryId,
            status: 'PROCESSED',
          };
        }
        await removeQueueJobSafely(existingJob);
      } else if (existingJob && jobState === 'failed') {
        await removeQueueJobSafely(existingJob);
      }

      const graceCutoff = new Date(Date.now() - enqueueGraceMs);
      const canReclaimNow =
        jobState === 'failed' ||
        jobState === 'completed' ||
        existing.updatedAt <= graceCutoff;

      if (!canReclaimNow) {
        // Never return 200 for an unqueued delivery whose queue state is not confirmed.
        throw new AppError('Webhook delivery enqueue is pending retry.', 503);
      }

      const reclaimTimestamp = new Date();
      const reclaimed = await prisma.gitHubWebhookDelivery.updateMany({
        where: {
          id: existing.id,
          status: 'RECEIVED',
          queuedAt: null,
          updatedAt: existing.updatedAt,
        },
        data: {
          status: 'RECEIVED',
          action: parsed.action,
          installationId: parsed.installationId,
          repositoryId: parsed.repositoryId,
          processingStartedAt: null,
          updatedAt: reclaimTimestamp,
        },
      });
      if (reclaimed.count !== 1) {
        throw new AppError('Webhook delivery enqueue is pending retry.', 503);
      }
      claim = {
        shouldProcess: true,
        deliveryRecordId: existing.id,
        leaseTimestamp: reclaimTimestamp,
      };
    }

    if (existing.status === 'FAILED') {
      // Remove any lingering failed BullMQ job before reusing deterministic jobId.
      try {
        const failedJob = await queue.getJob(parsed.deliveryId);
        const failedState = failedJob ? await failedJob.getState() : null;
        if (failedJob && ACTIVE_QUEUE_STATES.has(failedState)) {
          return {
            httpStatus: 202,
            duplicate: true,
            queued: true,
            deliveryId: parsed.deliveryId,
            status: 'RECEIVED',
          };
        }
        if (failedJob && (failedState === 'failed' || failedState === 'completed')) {
          await removeQueueJobSafely(failedJob);
        }
      } catch {
        throw new AppError('Webhook queue is temporarily unavailable.', 503);
      }
    }
  }

  if (!claim) {
    claim = await claimDelivery({
      deliveryId: parsed.deliveryId,
      event: parsed.event,
      action: parsed.action,
      installationId: parsed.installationId,
      repositoryId: parsed.repositoryId,
      receivedLeaseMs: enqueueGraceMs,
    });

    if (!claim.shouldProcess) {
      if (claim.duplicateStatus === 'PROCESSED') {
        return {
          httpStatus: 200,
          duplicate: true,
          queued: false,
          deliveryId: parsed.deliveryId,
          status: 'PROCESSED',
        };
      }
      // Never falsely return 200 when a concurrent request has claimed the row without confirming queuedAt.
      throw new AppError('Webhook delivery enqueue is pending retry.', 503);
    }
  }

  try {
    await queue.add(
      'github-webhook',
      {
        deliveryRecordId: claim.deliveryRecordId,
        deliveryId: parsed.deliveryId,
        event: parsed.event,
        action: parsed.action,
        payload: parsed.payload,
      },
      {
        jobId: parsed.deliveryId,
      }
    );
  } catch {
    await prisma.gitHubWebhookDelivery
      .updateMany({
        where: {
          id: claim.deliveryRecordId,
          status: 'RECEIVED',
          queuedAt: null,
          updatedAt: claim.leaseTimestamp,
        },
        data: {
          status: 'FAILED',
          processingStartedAt: null,
        },
      })
      .catch(() => {});
    throw new AppError('Webhook queue is temporarily unavailable.', 503);
  }

  // Only set queuedAt after BullMQ enqueue succeeds.
  await prisma.gitHubWebhookDelivery.updateMany({
    where: {
      id: claim.deliveryRecordId,
      status: 'RECEIVED',
      queuedAt: null,
    },
    data: { queuedAt: new Date() },
  });

  return {
    httpStatus: 202,
    duplicate: false,
    queued: true,
    deliveryId: parsed.deliveryId,
    status: 'RECEIVED',
  };
}

async function processWebhook({
  rawBody,
  signatureHeader,
  deliveryId,
  event,
  receivedLeaseMs = STALE_RECEIVED_LEASE_MS,
}) {
  const parsed = validateAndParseWebhook({
    rawBody,
    signatureHeader,
    deliveryId,
    event,
  });

  // 4. Claim delivery idempotently.
  const claim = await claimDelivery({
    deliveryId: parsed.deliveryId,
    event: parsed.event,
    action: parsed.action,
    installationId: parsed.installationId,
    repositoryId: parsed.repositoryId,
    receivedLeaseMs,
  });

  if (!claim.shouldProcess) {
    return {
      duplicate: true,
      deliveryId: parsed.deliveryId,
      status: claim.duplicateStatus,
    };
  }

  // 5. Fence on lease ownership, dispatch event, and mark PROCESSED atomically.
  try {
    const outcome = await executeClaimedDelivery({
      deliveryRecordId: claim.deliveryRecordId,
      leaseTimestamp: claim.leaseTimestamp,
      event: parsed.event,
      action: parsed.action,
      payload: parsed.payload,
    });

    return {
      duplicate: false,
      deliveryId: parsed.deliveryId,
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
  ENQUEUE_GRACE_MS,
  QUEUE_MISSING_CHECK_GRACE_MS,
  LEASE_HEARTBEAT_INTERVAL_MS,
  ACTIVE_QUEUE_STATES,
  mapWorkflowRunStatus,
  verifyWebhookSignature,
  validateAndParseWebhook,
  claimDelivery,
  executeClaimedDelivery,
  acquireWorkerLease,
  renewWorkerLease,
  releaseWorkerLease,
  markWorkerDeliveryFailed,
  removeQueueJobSafely,
  enqueueWebhook,
  processWebhook,
};
