const { isRedisConfigured } = require('./redis');
const { getSocketServer } = require('./socket');
const { getSocketEmitter } = require('./redisEmitter');

function getUserRoom(userId) {
  return `user:${userId}`;
}

function getProjectRoom(projectId) {
  return `project:${projectId}`;
}

function resolveBroadcaster({ io, emitter } = {}) {
  if (io) {
    return io;
  }
  const server = getSocketServer();
  if (server) {
    return server;
  }
  if (emitter) {
    return emitter;
  }
  if (isRedisConfigured()) {
    return getSocketEmitter();
  }
  return null;
}

/**
 * Build an allowlisted, safe payload for pipeline:execution-updated events.
 * Never includes tokens, webhook payloads, secrets, or sensitive user fields.
 */
function buildExecutionUpdatedPayload({ projectId, execution }) {
  return {
    projectId: String(projectId),
    executionId: String(execution.executionId || execution.id),
    pipelineId: String(execution.pipelineId),
    status: execution.status,
    conclusion: execution.conclusion ?? null,
    runNumber: execution.runNumber ?? null,
    runAttempt: execution.runAttempt ?? 1,
    branch: execution.branch ?? null,
    startedAt:
      execution.startedAt instanceof Date
        ? execution.startedAt.toISOString()
        : execution.startedAt ?? null,
    completedAt:
      execution.completedAt instanceof Date
        ? execution.completedAt.toISOString()
        : execution.completedAt ?? null,
    updatedAt:
      execution.updatedAt instanceof Date
        ? execution.updatedAt.toISOString()
        : execution.updatedAt ?? null,
  };
}

/**
 * Evict ONLY the removed user's sockets from the project room and notify them.
 * Does not disconnect the user or affect other project rooms or members.
 * Must only be called AFTER the database transaction has committed.
 */
async function publishProjectAccessRevoked({
  projectId,
  targetUserId,
  io,
  emitter,
} = {}) {
  const broadcaster = resolveBroadcaster({ io, emitter });
  if (!broadcaster || !projectId || !targetUserId) {
    return false;
  }

  const userRoom = getUserRoom(targetUserId);
  const projectRoom = getProjectRoom(projectId);

  try {
    broadcaster.in(userRoom).socketsLeave(projectRoom);
    broadcaster.to(userRoom).emit('project:access-revoked', {
      projectId: String(projectId),
    });
    return true;
  } catch (err) {
    console.error(
      `[realtime] Failed to evict user from project room: ${err?.message || 'Unknown error'}`
    );
    return false;
  }
}

/**
 * Broadcast a sanitized pipeline:execution-updated event to project:<projectId>.
 * Must only be called AFTER the database transaction has committed.
 */
async function publishExecutionUpdated({
  projectId,
  execution,
  io,
  emitter,
} = {}) {
  const broadcaster = resolveBroadcaster({ io, emitter });
  if (!broadcaster || !projectId || !execution) {
    return false;
  }

  const payload = buildExecutionUpdatedPayload({ projectId, execution });

  try {
    broadcaster
      .to(getProjectRoom(projectId))
      .emit('pipeline:execution-updated', payload);
    return true;
  } catch (err) {
    console.error(
      `[realtime] Failed to publish execution update: ${err?.message || 'Unknown error'}`
    );
    return false;
  }
}

/**
 * Build an allowlisted, safe payload for incident:* events.
 * Never includes internal IPs, DNS details, health-check URLs, or sensitive user fields.
 */
function buildIncidentEventPayload({ projectId, incident }) {
  return {
    projectId: String(projectId),
    incidentId: String(incident.id || incident.incidentId),
    title: incident.title,
    severity: incident.severity,
    status: incident.status,
    source: incident.source,
    applicationId: incident.applicationId ?? null,
    environmentId: incident.environmentId ?? null,
    deploymentId: incident.deploymentId ?? null,
    executionId: incident.executionId ?? null,
    acknowledgedAt:
      incident.acknowledgedAt instanceof Date
        ? incident.acknowledgedAt.toISOString()
        : incident.acknowledgedAt ?? null,
    resolvedAt:
      incident.resolvedAt instanceof Date
        ? incident.resolvedAt.toISOString()
        : incident.resolvedAt ?? null,
    updatedAt:
      incident.updatedAt instanceof Date
        ? incident.updatedAt.toISOString()
        : incident.updatedAt ?? null,
  };
}

function buildNotificationPayload(notification) {
  return {
    id: String(notification.id),
    projectId: notification.projectId ?? null,
    incidentId: notification.incidentId ?? null,
    type: notification.type,
    title: notification.title,
    message: notification.message,
    readAt:
      notification.readAt instanceof Date
        ? notification.readAt.toISOString()
        : notification.readAt ?? null,
    createdAt:
      notification.createdAt instanceof Date
        ? notification.createdAt.toISOString()
        : notification.createdAt ?? null,
  };
}

async function publishIncidentEvent({
  projectId,
  eventName,
  incident,
  io,
  emitter,
} = {}) {
  const broadcaster = resolveBroadcaster({ io, emitter });
  if (!broadcaster || !projectId || !eventName || !incident) {
    return false;
  }

  const payload = buildIncidentEventPayload({ projectId, incident });
  try {
    broadcaster.to(getProjectRoom(projectId)).emit(eventName, payload);
    return true;
  } catch (err) {
    console.error(
      `[realtime] Failed to publish ${eventName}: ${err?.message || 'Unknown error'}`
    );
    return false;
  }
}

async function publishNotificationCreated({ notification, io, emitter } = {}) {
  const broadcaster = resolveBroadcaster({ io, emitter });
  if (!broadcaster || !notification?.userId) {
    return false;
  }

  const payload = buildNotificationPayload(notification);
  try {
    broadcaster
      .to(getUserRoom(notification.userId))
      .emit('notification:created', payload);
    return true;
  } catch (err) {
    console.error(
      `[realtime] Failed to publish notification:created: ${err?.message || 'Unknown error'}`
    );
    return false;
  }
}

async function publishNotificationRead({ userId, payload, io, emitter } = {}) {
  const broadcaster = resolveBroadcaster({ io, emitter });
  if (!broadcaster || !userId) {
    return false;
  }

  try {
    broadcaster.to(getUserRoom(userId)).emit('notification:read', payload);
    return true;
  } catch (err) {
    console.error(
      `[realtime] Failed to publish notification:read: ${err?.message || 'Unknown error'}`
    );
    return false;
  }
}

module.exports = {
  getUserRoom,
  getProjectRoom,
  buildExecutionUpdatedPayload,
  buildIncidentEventPayload,
  buildNotificationPayload,
  publishProjectAccessRevoked,
  publishExecutionUpdated,
  publishIncidentEvent,
  publishNotificationCreated,
  publishNotificationRead,
};
