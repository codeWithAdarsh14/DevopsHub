const { prisma } = require('../../config/prisma');
const AppError = require('../../utils/appError');
const { performSafeHealthCheck } = require('./healthCheck.util');
const {
  ensureAutoIncidentInTx,
  emitIncidentAndNotifications,
} = require('../incidents/incident.service');

const APPLICATION_SELECT = {
  id: true,
  projectId: true,
  name: true,
  slug: true,
  description: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
};

const ENVIRONMENT_SELECT = {
  id: true,
  applicationId: true,
  name: true,
  type: true,
  url: true,
  healthCheckUrl: true,
  lastHealthStatus: true,
  lastHealthCheckedAt: true,
  lastHealthStatusCode: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
};

async function createApplication(projectId, { name, slug, description }) {
  try {
    return await prisma.application.create({
      data: {
        projectId,
        name: name.trim(),
        slug: slug.trim(),
        description:
          description === undefined || description === null
            ? null
            : description.trim() || null,
      },
      select: APPLICATION_SELECT,
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      throw new AppError(
        'An application with this slug already exists in the project.',
        409
      );
    }
    throw error;
  }
}

async function listApplications(projectId) {
  return prisma.application.findMany({
    where: { projectId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: APPLICATION_SELECT,
  });
}

async function getApplicationById(projectId, applicationId) {
  const app = await prisma.application.findFirst({
    where: { id: applicationId, projectId },
    select: APPLICATION_SELECT,
  });
  if (!app) {
    throw new AppError('Application not found.', 404);
  }
  return app;
}

async function updateApplication(projectId, applicationId, payload) {
  const existing = await prisma.application.findFirst({
    where: { id: applicationId, projectId },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError('Application not found.', 404);
  }

  const data = {};
  if (Object.prototype.hasOwnProperty.call(payload, 'name')) {
    data.name = payload.name.trim();
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'description')) {
    data.description =
      payload.description === null ? null : payload.description.trim() || null;
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'isActive')) {
    data.isActive = payload.isActive;
  }

  return prisma.application.update({
    where: { id: existing.id },
    data,
    select: APPLICATION_SELECT,
  });
}

async function createEnvironment(projectId, applicationId, payload) {
  const app = await prisma.application.findFirst({
    where: { id: applicationId, projectId },
    select: { id: true, isActive: true },
  });
  if (!app) {
    throw new AppError('Application not found.', 404);
  }
  if (!app.isActive) {
    throw new AppError('Cannot add environments to an inactive application.', 409);
  }

  try {
    return await prisma.environment.create({
      data: {
        applicationId: app.id,
        name: payload.name.trim(),
        type: payload.type,
        url:
          payload.url === undefined || payload.url === null || payload.url === ''
            ? null
            : payload.url.trim(),
        healthCheckUrl:
          payload.healthCheckUrl === undefined ||
          payload.healthCheckUrl === null ||
          payload.healthCheckUrl === ''
            ? null
            : payload.healthCheckUrl.trim(),
      },
      select: ENVIRONMENT_SELECT,
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      throw new AppError(
        'An environment with this name already exists for this application.',
        409
      );
    }
    throw error;
  }
}

async function listEnvironments(projectId, applicationId) {
  const app = await prisma.application.findFirst({
    where: { id: applicationId, projectId },
    select: { id: true },
  });
  if (!app) {
    throw new AppError('Application not found.', 404);
  }

  return prisma.environment.findMany({
    where: { applicationId: app.id },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: ENVIRONMENT_SELECT,
  });
}

async function updateEnvironment(projectId, applicationId, environmentId, payload) {
  const envRecord = await prisma.environment.findFirst({
    where: {
      id: environmentId,
      applicationId,
      application: { projectId },
    },
    select: { id: true },
  });
  if (!envRecord) {
    throw new AppError('Environment not found.', 404);
  }

  const data = {};
  if (Object.prototype.hasOwnProperty.call(payload, 'name')) {
    data.name = payload.name.trim();
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'type')) {
    data.type = payload.type;
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'url')) {
    data.url =
      payload.url === null || payload.url === '' ? null : payload.url.trim();
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'healthCheckUrl')) {
    data.healthCheckUrl =
      payload.healthCheckUrl === null || payload.healthCheckUrl === ''
        ? null
        : payload.healthCheckUrl.trim();
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'isActive')) {
    data.isActive = payload.isActive;
  }

  try {
    return await prisma.environment.update({
      where: { id: envRecord.id },
      data,
      select: ENVIRONMENT_SELECT,
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      throw new AppError(
        'An environment with this name already exists for this application.',
        409
      );
    }
    throw error;
  }
}

async function runEnvironmentHealthCheck(
  projectId,
  applicationId,
  environmentId,
  { healthCheckFn = performSafeHealthCheck } = {}
) {
  const envRecord = await prisma.environment.findFirst({
    where: {
      id: environmentId,
      applicationId,
      application: { projectId },
    },
    select: {
      id: true,
      url: true,
      healthCheckUrl: true,
      isActive: true,
      application: {
        select: { isActive: true },
      },
    },
  });

  if (!envRecord) {
    throw new AppError('Environment not found.', 404);
  }

  if (!envRecord.application.isActive || !envRecord.isActive) {
    throw new AppError(
      'Cannot run health checks on an inactive application or environment.',
      409
    );
  }

  const targetUrl = envRecord.healthCheckUrl || envRecord.url;
  if (!targetUrl) {
    throw new AppError(
      'No healthCheckUrl or url is configured for this environment.',
      400
    );
  }

  const checkResult = await healthCheckFn(targetUrl);

  const updated = await prisma.environment.update({
    where: { id: envRecord.id },
    data: {
      lastHealthStatus: checkResult.status,
      lastHealthCheckedAt: checkResult.checkedAt,
      lastHealthStatusCode: checkResult.statusCode,
    },
    select: ENVIRONMENT_SELECT,
  });

  // Best-effort automatic incident creation on UNHEALTHY health check.
  // Healthy checks must NEVER auto-resolve incidents.
  if (updated.lastHealthStatus === 'UNHEALTHY') {
    try {
      const autoResult = await prisma.$transaction(
        async (tx) => {
          // Serialize concurrent health checks for this environment row.
          const lockedEnvs = await tx.$queryRaw`
            SELECT "id", "name", "applicationId"
            FROM "Environment"
            WHERE "id" = ${updated.id}::uuid
            FOR UPDATE
          `;
          const lockedEnv = lockedEnvs?.[0];
          if (!lockedEnv) {
            return null;
          }

          const statusDetail =
            updated.lastHealthStatusCode !== null
              ? `HTTP status ${updated.lastHealthStatusCode}`
              : 'endpoint unreachable or timed out';

          return ensureAutoIncidentInTx(tx, {
            projectId,
            applicationId: lockedEnv.applicationId,
            environmentId: lockedEnv.id,
            source: 'HEALTH_CHECK',
            severity: 'HIGH',
            title: `Environment "${lockedEnv.name}" is unhealthy`,
            description: `Automated health check reported UNHEALTHY (${statusDetail}).`,
            dedupeKey: `env:${lockedEnv.id}:unhealthy`,
          });
        },
        { maxWait: 10000, timeout: 15000 }
      );

      if (autoResult?.created) {
        await emitIncidentAndNotifications({
          projectId,
          eventName: 'incident:created',
          incident: autoResult.incident,
          notifications: autoResult.notifications,
        });
      }
    } catch (err) {
      console.error(
        `[incidents] Failed to record health-check incident: ${err?.message || 'Unknown error'}`
      );
    }
  }

  return {
    environmentId: updated.id,
    status: updated.lastHealthStatus,
    statusCode: updated.lastHealthStatusCode,
    checkedAt: updated.lastHealthCheckedAt,
    reason: checkResult.reason,
  };
}

module.exports = {
  APPLICATION_SELECT,
  ENVIRONMENT_SELECT,
  createApplication,
  listApplications,
  getApplicationById,
  updateApplication,
  createEnvironment,
  listEnvironments,
  updateEnvironment,
  runEnvironmentHealthCheck,
};
