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

module.exports = {
  getUserRoom,
  getProjectRoom,
  buildExecutionUpdatedPayload,
  publishProjectAccessRevoked,
  publishExecutionUpdated,
};
