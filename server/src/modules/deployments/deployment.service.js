const { prisma } = require('../../config/prisma');
const AppError = require('../../utils/appError');
const { logAuditEvent } = require('../admin/audit.service');
const {
  ensureAutoIncidentInTx,
  emitIncidentAndNotifications,
} = require('../incidents/incident.service');

const ALLOWED_TRANSITIONS = {
  PENDING: new Set(['IN_PROGRESS']),
  IN_PROGRESS: new Set(['SUCCESS', 'FAILURE']),
  SUCCESS: new Set(),
  FAILURE: new Set(),
  ROLLED_BACK: new Set(),
};

const DEPLOYMENT_SELECT = {
  id: true,
  projectId: true,
  executionId: true,
  applicationId: true,
  environmentId: true,
  triggeredById: true,
  rollbackOfId: true,
  rollbackReason: true,
  environment: true,
  status: true,
  commitSha: true,
  version: true,
  deployedAt: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
  application: {
    select: {
      id: true,
      name: true,
      slug: true,
      isActive: true,
    },
  },
  environmentRef: {
    select: {
      id: true,
      name: true,
      type: true,
      url: true,
      lastHealthStatus: true,
      isActive: true,
    },
  },
  execution: {
    select: {
      id: true,
      pipelineId: true,
      status: true,
      conclusion: true,
      runNumber: true,
      runAttempt: true,
      branch: true,
      commitSha: true,
      htmlUrl: true,
      startedAt: true,
      completedAt: true,
    },
  },
  triggeredBy: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
  rollbackOf: {
    select: {
      id: true,
      status: true,
      version: true,
      commitSha: true,
      completedAt: true,
    },
  },
  rollbacks: {
    select: {
      id: true,
      status: true,
      rollbackReason: true,
      completedAt: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  },
};

async function createDeployment(projectId, actorUserId, payload) {
  return prisma.$transaction(
    async (tx) => {
      let resolvedEnvironmentName = payload.environment;

      if (payload.applicationId) {
        const app = await tx.application.findFirst({
          where: { id: payload.applicationId, projectId },
          select: { id: true, isActive: true },
        });
        if (!app) {
          throw new AppError('Application not found.', 404);
        }
        if (!app.isActive) {
          throw new AppError(
            'Cannot create a deployment for an inactive application.',
            409
          );
        }
      }

      if (payload.environmentId) {
        const envRecord = await tx.environment.findFirst({
          where: {
            id: payload.environmentId,
            applicationId: payload.applicationId,
            application: { projectId },
          },
          select: { id: true, name: true, isActive: true },
        });
        if (!envRecord) {
          throw new AppError('Environment not found.', 404);
        }
        if (!envRecord.isActive) {
          throw new AppError(
            'Cannot create a deployment for an inactive environment.',
            409
          );
        }
        resolvedEnvironmentName = envRecord.name;
      }

      if (payload.executionId) {
        const execution = await tx.pipelineExecution.findFirst({
          where: {
            id: payload.executionId,
            pipeline: { projectId },
          },
          select: { id: true },
        });
        if (!execution) {
          throw new AppError('Pipeline execution not found.', 404);
        }
      }

      const created = await tx.deployment.create({
        data: {
          projectId,
          applicationId: payload.applicationId,
          environmentId: payload.environmentId,
          executionId: payload.executionId,
          triggeredById: actorUserId,
          environment: resolvedEnvironmentName,
          status: 'PENDING',
          commitSha: payload.commitSha,
          version: payload.version,
          deployedAt: payload.deployedAt,
        },
        select: DEPLOYMENT_SELECT,
      });

      await logAuditEvent(
        {
          actorId: actorUserId,
          action: 'DEPLOYMENT_CREATED',
          targetType: 'Deployment',
          targetId: created.id,
          metadata: {
            projectId,
            applicationId: created.applicationId,
            environmentId: created.environmentId,
            executionId: created.executionId,
            environment: created.environment,
          },
        },
        tx
      );

      return created;
    },
    { maxWait: 10000, timeout: 15000 }
  );
}

async function listDeployments(
  projectId,
  { page = 1, limit = 20, applicationId, environmentId, status } = {}
) {
  const safePage = Number.isInteger(page) && page >= 1 ? page : 1;
  const safeLimit =
    Number.isInteger(limit) && limit >= 1 && limit <= 100 ? limit : 20;

  const where = { projectId };
  if (applicationId) {
    where.applicationId = applicationId;
  }
  if (environmentId) {
    where.environmentId = environmentId;
  }
  if (status) {
    where.status = status;
  }

  const [total, deployments] = await prisma.$transaction([
    prisma.deployment.count({ where }),
    prisma.deployment.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
      select: DEPLOYMENT_SELECT,
    }),
  ]);

  return {
    deployments,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit) || 0,
    },
  };
}

async function getDeploymentById(projectId, deploymentId) {
  const deployment = await prisma.deployment.findFirst({
    where: { id: deploymentId, projectId },
    select: DEPLOYMENT_SELECT,
  });
  if (!deployment) {
    throw new AppError('Deployment not found.', 404);
  }
  return deployment;
}

async function updateDeploymentStatus(
  projectId,
  deploymentId,
  actorUserId,
  nextStatus,
  realtimeOptions = {}
) {
  const { deployment, autoIncidentResult } = await prisma.$transaction(
    async (tx) => {
      const lockedRows = await tx.$queryRaw`
        SELECT "id", "projectId", "applicationId", "environmentId", "environment",
               "status", "deployedAt", "completedAt", "rollbackOfId"
        FROM "Deployment"
        WHERE "id" = ${deploymentId}::uuid AND "projectId" = ${projectId}::uuid
        FOR UPDATE
      `;
      const current = lockedRows?.[0];
      if (!current) {
        throw new AppError('Deployment not found.', 404);
      }

      const allowedNext = ALLOWED_TRANSITIONS[current.status];
      if (!allowedNext || !allowedNext.has(nextStatus)) {
        throw new AppError(
          `Invalid deployment status transition from ${current.status} to ${nextStatus}.`,
          409
        );
      }

      const now = new Date();
      const updateData = { status: nextStatus };
      if (nextStatus === 'SUCCESS') {
        updateData.completedAt = now;
        if (!current.deployedAt) {
          updateData.deployedAt = now;
        }
      } else if (nextStatus === 'FAILURE') {
        updateData.completedAt = now;
      }

      const updatedCount = await tx.deployment.updateMany({
        where: {
          id: current.id,
          projectId,
          status: current.status,
        },
        data: updateData,
      });
      if (updatedCount.count !== 1) {
        throw new AppError(
          'Deployment status changed concurrently. Please retry.',
          409
        );
      }

      if (current.rollbackOfId) {
        if (nextStatus === 'SUCCESS') {
          const originalRows = await tx.$queryRaw`
            SELECT "id", "status", "completedAt"
            FROM "Deployment"
            WHERE "id" = ${current.rollbackOfId}::uuid AND "projectId" = ${projectId}::uuid
            FOR UPDATE
          `;
          const original = originalRows?.[0];
          if (!original || original.status !== 'SUCCESS') {
            throw new AppError(
              'Original deployment is no longer eligible to be marked ROLLED_BACK.',
              409
            );
          }

          const origUpdated = await tx.deployment.updateMany({
            where: {
              id: original.id,
              projectId,
              status: 'SUCCESS',
            },
            data: {
              status: 'ROLLED_BACK',
              completedAt: original.completedAt || now,
            },
          });
          if (origUpdated.count !== 1) {
            throw new AppError(
              'Original deployment status changed concurrently.',
              409
            );
          }

          await logAuditEvent(
            {
              actorId: actorUserId,
              action: 'DEPLOYMENT_ROLLBACK_SUCCEEDED',
              targetType: 'Deployment',
              targetId: original.id,
              metadata: {
                projectId,
                rollbackDeploymentId: current.id,
              },
            },
            tx
          );
        } else if (nextStatus === 'FAILURE') {
          await logAuditEvent(
            {
              actorId: actorUserId,
              action: 'DEPLOYMENT_ROLLBACK_FAILED',
              targetType: 'Deployment',
              targetId: current.rollbackOfId,
              metadata: {
                projectId,
                rollbackDeploymentId: current.id,
              },
            },
            tx
          );
        }
      }

      let incidentResult = null;
      if (nextStatus === 'FAILURE') {
        incidentResult = await ensureAutoIncidentInTx(tx, {
          projectId,
          applicationId: current.applicationId,
          environmentId: current.environmentId,
          deploymentId: current.id,
          source: 'DEPLOYMENT_FAILURE',
          severity: 'HIGH',
          title: `Deployment failed on "${current.environment}"`,
          description: current.rollbackOfId
            ? 'Rollback deployment transitioned to FAILURE.'
            : 'Deployment transitioned to FAILURE.',
          dedupeKey: `dep:${current.id}:failed`,
        });
      }

      await logAuditEvent(
        {
          actorId: actorUserId,
          action: 'DEPLOYMENT_STATUS_UPDATED',
          targetType: 'Deployment',
          targetId: current.id,
          metadata: {
            projectId,
            fromStatus: current.status,
            toStatus: nextStatus,
            rollbackOfId: current.rollbackOfId,
          },
        },
        tx
      );

      const full = await tx.deployment.findUnique({
        where: { id: current.id },
        select: DEPLOYMENT_SELECT,
      });
      return { deployment: full, autoIncidentResult: incidentResult };
    },
    { maxWait: 10000, timeout: 15000 }
  );

  if (autoIncidentResult?.created) {
    await emitIncidentAndNotifications({
      projectId,
      eventName: 'incident:created',
      incident: autoIncidentResult.incident,
      notifications: autoIncidentResult.notifications,
      io: realtimeOptions.io,
      emitter: realtimeOptions.emitter,
    });
  }

  return deployment;
}

async function createRollbackRequest(
  projectId,
  targetDeploymentId,
  actorUserId,
  { reason }
) {
  return prisma.$transaction(
    async (tx) => {
      // Locking the target deployment serializes concurrent rollback requests for the same target.
      const lockedRows = await tx.$queryRaw`
        SELECT "id", "projectId", "applicationId", "environmentId", "environment",
               "status", "commitSha", "version", "rollbackOfId"
        FROM "Deployment"
        WHERE "id" = ${targetDeploymentId}::uuid AND "projectId" = ${projectId}::uuid
        FOR UPDATE
      `;
      const target = lockedRows?.[0];
      if (!target) {
        throw new AppError('Deployment not found.', 404);
      }

      if (target.rollbackOfId !== null) {
        throw new AppError(
          'Cannot create a rollback request for a rollback deployment.',
          409
        );
      }

      if (target.status !== 'SUCCESS') {
        throw new AppError(
          'Only deployments in SUCCESS status can be rolled back.',
          409
        );
      }

      if (target.applicationId) {
        const app = await tx.application.findFirst({
          where: { id: target.applicationId, projectId },
          select: { id: true },
        });
        if (!app) {
          throw new AppError(
            'Linked application does not belong to this project.',
            409
          );
        }
      }

      if (target.environmentId) {
        const envRecord = await tx.environment.findFirst({
          where: {
            id: target.environmentId,
            applicationId: target.applicationId,
            application: { projectId },
          },
          select: { id: true },
        });
        if (!envRecord) {
          throw new AppError(
            'Linked environment does not belong to this project.',
            409
          );
        }
      }

      const existingRollback = await tx.deployment.findFirst({
        where: {
          projectId,
          rollbackOfId: target.id,
          status: { in: ['PENDING', 'IN_PROGRESS', 'SUCCESS'] },
        },
        select: { id: true, status: true },
      });

      if (existingRollback) {
        if (existingRollback.status === 'SUCCESS') {
          throw new AppError(
            'This deployment has already been rolled back.',
            409
          );
        }
        throw new AppError(
          'An active rollback request already exists for this deployment.',
          409
        );
      }

      const rollback = await tx.deployment.create({
        data: {
          projectId,
          applicationId: target.applicationId,
          environmentId: target.environmentId,
          environment: target.environment,
          triggeredById: actorUserId,
          rollbackOfId: target.id,
          rollbackReason: reason.trim(),
          status: 'PENDING',
          commitSha: target.commitSha,
          version: target.version,
        },
        select: DEPLOYMENT_SELECT,
      });

      await logAuditEvent(
        {
          actorId: actorUserId,
          action: 'DEPLOYMENT_ROLLBACK_REQUESTED',
          targetType: 'Deployment',
          targetId: rollback.id,
          metadata: {
            projectId,
            rollbackOfId: target.id,
            reason: rollback.rollbackReason,
          },
        },
        tx
      );

      return rollback;
    },
    { maxWait: 10000, timeout: 15000 }
  );
}

module.exports = {
  ALLOWED_TRANSITIONS,
  DEPLOYMENT_SELECT,
  createDeployment,
  listDeployments,
  getDeploymentById,
  updateDeploymentStatus,
  createRollbackRequest,
};
