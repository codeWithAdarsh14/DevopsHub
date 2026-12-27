const { prisma } = require('../../config/prisma');
const {
  publishIncidentEvent,
  publishNotificationCreated,
} = require('../../config/realtime');
const AppError = require('../../utils/appError');
const { logAuditEvent } = require('../admin/audit.service');
const {
  createIncidentNotificationsInTx,
} = require('../notifications/notification.service');

async function emitIncidentAndNotifications({
  projectId,
  eventName,
  incident,
  notifications = [],
  io,
  emitter,
} = {}) {
  if (!incident) {
    return;
  }
  await publishIncidentEvent({ projectId, eventName, incident, io, emitter });
  for (const notification of notifications) {
    await publishNotificationCreated({ notification, io, emitter });
  }
}

/**
 * Create or reuse an active (OPEN or ACKNOWLEDGED) automated incident inside an
 * existing transaction where the caller already holds a row lock (SELECT ... FOR UPDATE)
 * on the monitored Environment, Deployment, or PipelineExecution row.
 * Never reopens historical RESOLVED incidents.
 */
async function ensureAutoIncidentInTx(
  tx,
  {
    projectId,
    applicationId = null,
    environmentId = null,
    deploymentId = null,
    executionId = null,
    source,
    severity = 'HIGH',
    title,
    description = null,
    dedupeKey,
  }
) {
  const existing = await tx.incident.findFirst({
    where: {
      projectId,
      dedupeKey,
      status: { in: ['OPEN', 'ACKNOWLEDGED'] },
    },
    select: {
      id: true,
      projectId: true,
      status: true,
      severity: true,
      title: true,
      source: true,
    },
  });

  if (existing) {
    return { created: false, incident: existing, notifications: [] };
  }

  const created = await tx.incident.create({
    data: {
      projectId,
      applicationId,
      environmentId,
      deploymentId,
      executionId,
      title,
      description,
      severity,
      status: 'OPEN',
      source,
      dedupeKey,
      createdById: null,
    },
    select: {
      id: true,
      projectId: true,
      applicationId: true,
      environmentId: true,
      deploymentId: true,
      executionId: true,
      title: true,
      severity: true,
      status: true,
      source: true,
      acknowledgedAt: true,
      resolvedAt: true,
      updatedAt: true,
    },
  });

  await tx.incidentEvent.create({
    data: {
      incidentId: created.id,
      actorId: null,
      type: 'AUTOMATICALLY_CREATED',
      message: `Incident automatically created from ${source}.`,
      metadata: { source, severity, dedupeKey },
    },
  });

  await logAuditEvent(
    {
      actorId: null,
      action: 'INCIDENT_CREATED',
      targetType: 'Incident',
      targetId: created.id,
      metadata: {
        projectId,
        automated: true,
        source,
        severity,
        dedupeKey,
      },
    },
    tx
  );

  // Automated incidents notify all project members without inventing an actor.
  const notifications = await createIncidentNotificationsInTx(tx, {
    projectId,
    incidentId: created.id,
    type: 'INCIDENT_OPENED',
    title: `Incident opened: ${created.title}`,
    message: description || `An automated ${severity} incident was opened (${source}).`,
    excludeUserId: null,
  });

  return { created: true, incident: created, notifications };
}

const SAFE_ACTOR_SELECT = {
  id: true,
  name: true,
  email: true,
};

const INCIDENT_SELECT = {
  id: true,
  projectId: true,
  applicationId: true,
  environmentId: true,
  deploymentId: true,
  executionId: true,
  title: true,
  description: true,
  severity: true,
  status: true,
  source: true,
  createdById: true,
  acknowledgedById: true,
  acknowledgedAt: true,
  resolvedById: true,
  resolvedAt: true,
  resolutionSummary: true,
  createdAt: true,
  updatedAt: true,
  application: {
    select: { id: true, name: true, slug: true, isActive: true },
  },
  environment: {
    select: { id: true, name: true, type: true, lastHealthStatus: true, isActive: true },
  },
  deployment: {
    select: { id: true, status: true, version: true, commitSha: true, environment: true },
  },
  execution: {
    select: {
      id: true,
      pipelineId: true,
      status: true,
      conclusion: true,
      runNumber: true,
      branch: true,
    },
  },
  createdBy: { select: SAFE_ACTOR_SELECT },
  acknowledgedBy: { select: SAFE_ACTOR_SELECT },
  resolvedBy: { select: SAFE_ACTOR_SELECT },
};

const INCIDENT_DETAIL_SELECT = {
  ...INCIDENT_SELECT,
  events: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      type: true,
      message: true,
      metadata: true,
      createdAt: true,
      actor: { select: SAFE_ACTOR_SELECT },
    },
  },
};

async function createIncident(projectId, actorUserId, payload, realtimeOptions = {}) {
  const { incident, notifications } = await prisma.$transaction(
    async (tx) => {
      if (payload.applicationId) {
        const app = await tx.application.findFirst({
          where: { id: payload.applicationId, projectId },
          select: { id: true },
        });
        if (!app) {
          throw new AppError('Application not found.', 404);
        }
      }

      if (payload.environmentId) {
        const envRecord = await tx.environment.findFirst({
          where: {
            id: payload.environmentId,
            applicationId: payload.applicationId,
            application: { projectId },
          },
          select: { id: true },
        });
        if (!envRecord) {
          throw new AppError('Environment not found.', 404);
        }
      }

      if (payload.deploymentId) {
        const dep = await tx.deployment.findFirst({
          where: { id: payload.deploymentId, projectId },
          select: { id: true },
        });
        if (!dep) {
          throw new AppError('Deployment not found.', 404);
        }
      }

      if (payload.executionId) {
        const exec = await tx.pipelineExecution.findFirst({
          where: {
            id: payload.executionId,
            pipeline: { projectId },
          },
          select: { id: true },
        });
        if (!exec) {
          throw new AppError('Pipeline execution not found.', 404);
        }
      }

      const created = await tx.incident.create({
        data: {
          projectId,
          applicationId: payload.applicationId,
          environmentId: payload.environmentId,
          deploymentId: payload.deploymentId,
          executionId: payload.executionId,
          title: payload.title,
          description: payload.description,
          severity: payload.severity,
          status: 'OPEN',
          source: 'MANUAL',
          createdById: actorUserId,
        },
        select: { id: true, title: true, severity: true, status: true, source: true },
      });

      await tx.incidentEvent.create({
        data: {
          incidentId: created.id,
          actorId: actorUserId,
          type: 'CREATED',
          message: `Incident created with severity ${created.severity}.`,
          metadata: {
            severity: created.severity,
            source: created.source,
          },
        },
      });

      await logAuditEvent(
        {
          actorId: actorUserId,
          action: 'INCIDENT_CREATED',
          targetType: 'Incident',
          targetId: created.id,
          metadata: {
            projectId,
            severity: created.severity,
            source: created.source,
          },
        },
        tx
      );

      const createdNotifications = await createIncidentNotificationsInTx(tx, {
        projectId,
        incidentId: created.id,
        type: 'INCIDENT_OPENED',
        title: `Incident opened: ${created.title}`,
        message: `A ${created.severity} incident was opened.`,
        excludeUserId: actorUserId,
      });

      const full = await tx.incident.findUnique({
        where: { id: created.id },
        select: INCIDENT_DETAIL_SELECT,
      });
      return { incident: full, notifications: createdNotifications };
    },
    { maxWait: 10000, timeout: 15000 }
  );

  await emitIncidentAndNotifications({
    projectId,
    eventName: 'incident:created',
    incident,
    notifications,
    io: realtimeOptions.io,
    emitter: realtimeOptions.emitter,
  });

  return incident;
}

async function listIncidents(
  projectId,
  { page = 1, limit = 20, status, severity, applicationId, environmentId } = {}
) {
  const safePage = Number.isInteger(page) && page >= 1 ? page : 1;
  const safeLimit =
    Number.isInteger(limit) && limit >= 1 && limit <= 100 ? limit : 20;

  const where = { projectId };
  if (status) where.status = status;
  if (severity) where.severity = severity;
  if (applicationId) where.applicationId = applicationId;
  if (environmentId) where.environmentId = environmentId;

  const [total, incidents] = await prisma.$transaction([
    prisma.incident.count({ where }),
    prisma.incident.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
      select: INCIDENT_SELECT,
    }),
  ]);

  return {
    incidents,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit) || 0,
    },
  };
}

async function getIncidentById(projectId, incidentId) {
  const incident = await prisma.incident.findFirst({
    where: { id: incidentId, projectId },
    select: INCIDENT_DETAIL_SELECT,
  });
  if (!incident) {
    throw new AppError('Incident not found.', 404);
  }
  return incident;
}

async function updateIncident(
  projectId,
  incidentId,
  actorUserId,
  payload,
  realtimeOptions = {}
) {
  const incident = await prisma.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw`
        SELECT "id", "status", "title", "description", "severity"
        FROM "Incident"
        WHERE "id" = ${incidentId}::uuid AND "projectId" = ${projectId}::uuid
        FOR UPDATE
      `;
      const current = locked?.[0];
      if (!current) {
        throw new AppError('Incident not found.', 404);
      }

      if (current.status === 'RESOLVED') {
        throw new AppError('Cannot modify a resolved incident.', 409);
      }

      const data = {};
      if (Object.prototype.hasOwnProperty.call(payload, 'title')) {
        data.title = payload.title;
      }
      if (Object.prototype.hasOwnProperty.call(payload, 'description')) {
        data.description = payload.description;
      }
      if (Object.prototype.hasOwnProperty.call(payload, 'severity')) {
        data.severity = payload.severity;
      }

      const updatedCount = await tx.incident.updateMany({
        where: {
          id: current.id,
          projectId,
          status: current.status,
        },
        data,
      });
      if (updatedCount.count !== 1) {
        throw new AppError(
          'Incident state changed concurrently. Please retry.',
          409
        );
      }

      await tx.incidentEvent.create({
        data: {
          incidentId: current.id,
          actorId: actorUserId,
          type: 'UPDATED',
          message: 'Incident details updated.',
          metadata: {
            updatedFields: Object.keys(data),
            ...(data.severity && data.severity !== current.severity
              ? { fromSeverity: current.severity, toSeverity: data.severity }
              : {}),
          },
        },
      });

      await logAuditEvent(
        {
          actorId: actorUserId,
          action: 'INCIDENT_UPDATED',
          targetType: 'Incident',
          targetId: current.id,
          metadata: {
            projectId,
            updatedFields: Object.keys(data),
          },
        },
        tx
      );

      return tx.incident.findUnique({
        where: { id: current.id },
        select: INCIDENT_DETAIL_SELECT,
      });
    },
    { maxWait: 10000, timeout: 15000 }
  );

  await emitIncidentAndNotifications({
    projectId,
    eventName: 'incident:updated',
    incident,
    io: realtimeOptions.io,
    emitter: realtimeOptions.emitter,
  });

  return incident;
}

async function acknowledgeIncident(
  projectId,
  incidentId,
  actorUserId,
  realtimeOptions = {}
) {
  const { incident, notifications } = await prisma.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw`
        SELECT "id", "status", "title"
        FROM "Incident"
        WHERE "id" = ${incidentId}::uuid AND "projectId" = ${projectId}::uuid
        FOR UPDATE
      `;
      const current = locked?.[0];
      if (!current) {
        throw new AppError('Incident not found.', 404);
      }

      if (current.status !== 'OPEN') {
        throw new AppError(
          `Cannot acknowledge an incident in ${current.status} status.`,
          409
        );
      }

      const now = new Date();
      const updatedCount = await tx.incident.updateMany({
        where: {
          id: current.id,
          projectId,
          status: 'OPEN',
        },
        data: {
          status: 'ACKNOWLEDGED',
          acknowledgedById: actorUserId,
          acknowledgedAt: now,
        },
      });
      if (updatedCount.count !== 1) {
        throw new AppError(
          'Incident state changed concurrently. Please retry.',
          409
        );
      }

      await tx.incidentEvent.create({
        data: {
          incidentId: current.id,
          actorId: actorUserId,
          type: 'ACKNOWLEDGED',
          message: 'Incident acknowledged.',
          metadata: { fromStatus: 'OPEN', toStatus: 'ACKNOWLEDGED' },
        },
      });

      await logAuditEvent(
        {
          actorId: actorUserId,
          action: 'INCIDENT_ACKNOWLEDGED',
          targetType: 'Incident',
          targetId: current.id,
          metadata: { projectId, fromStatus: 'OPEN', toStatus: 'ACKNOWLEDGED' },
        },
        tx
      );

      const createdNotifications = await createIncidentNotificationsInTx(tx, {
        projectId,
        incidentId: current.id,
        type: 'INCIDENT_ACKNOWLEDGED',
        title: `Incident acknowledged: ${current.title}`,
        message: 'Incident was acknowledged and is being investigated.',
        excludeUserId: actorUserId,
      });

      const full = await tx.incident.findUnique({
        where: { id: current.id },
        select: INCIDENT_DETAIL_SELECT,
      });
      return { incident: full, notifications: createdNotifications };
    },
    { maxWait: 10000, timeout: 15000 }
  );

  await emitIncidentAndNotifications({
    projectId,
    eventName: 'incident:acknowledged',
    incident,
    notifications,
    io: realtimeOptions.io,
    emitter: realtimeOptions.emitter,
  });

  return incident;
}

async function resolveIncident(
  projectId,
  incidentId,
  actorUserId,
  { resolutionSummary = null } = {},
  realtimeOptions = {}
) {
  const { incident, notifications } = await prisma.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw`
        SELECT "id", "status", "title"
        FROM "Incident"
        WHERE "id" = ${incidentId}::uuid AND "projectId" = ${projectId}::uuid
        FOR UPDATE
      `;
      const current = locked?.[0];
      if (!current) {
        throw new AppError('Incident not found.', 404);
      }

      if (current.status === 'RESOLVED') {
        throw new AppError('Incident is already resolved.', 409);
      }

      const now = new Date();
      const updatedCount = await tx.incident.updateMany({
        where: {
          id: current.id,
          projectId,
          status: current.status,
        },
        data: {
          status: 'RESOLVED',
          resolvedById: actorUserId,
          resolvedAt: now,
          resolutionSummary,
        },
      });
      if (updatedCount.count !== 1) {
        throw new AppError(
          'Incident state changed concurrently. Please retry.',
          409
        );
      }

      await tx.incidentEvent.create({
        data: {
          incidentId: current.id,
          actorId: actorUserId,
          type: 'RESOLVED',
          message: resolutionSummary
            ? `Incident resolved: ${resolutionSummary}`
            : 'Incident resolved.',
          metadata: { fromStatus: current.status, toStatus: 'RESOLVED' },
        },
      });

      await logAuditEvent(
        {
          actorId: actorUserId,
          action: 'INCIDENT_RESOLVED',
          targetType: 'Incident',
          targetId: current.id,
          metadata: {
            projectId,
            fromStatus: current.status,
            toStatus: 'RESOLVED',
          },
        },
        tx
      );

      const createdNotifications = await createIncidentNotificationsInTx(tx, {
        projectId,
        incidentId: current.id,
        type: 'INCIDENT_RESOLVED',
        title: `Incident resolved: ${current.title}`,
        message: resolutionSummary || 'Incident has been resolved.',
        excludeUserId: actorUserId,
      });

      const full = await tx.incident.findUnique({
        where: { id: current.id },
        select: INCIDENT_DETAIL_SELECT,
      });
      return { incident: full, notifications: createdNotifications };
    },
    { maxWait: 10000, timeout: 15000 }
  );

  await emitIncidentAndNotifications({
    projectId,
    eventName: 'incident:resolved',
    incident,
    notifications,
    io: realtimeOptions.io,
    emitter: realtimeOptions.emitter,
  });

  return incident;
}

module.exports = {
  INCIDENT_SELECT,
  INCIDENT_DETAIL_SELECT,
  emitIncidentAndNotifications,
  ensureAutoIncidentInTx,
  createIncident,
  listIncidents,
  getIncidentById,
  updateIncident,
  acknowledgeIncident,
  resolveIncident,
};
