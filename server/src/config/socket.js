const { Server } = require('socket.io');
const { createAdapter } = require('@socket.io/redis-adapter');
const env = require('./env');
const { prisma } = require('./prisma');
const { createRedisClient, disconnectClient, isRedisConfigured } = require('./redis');
const { verifyAccessToken } = require('../utils/jwt');
const { SAFE_USER_SELECT } = require('../middleware/authMiddleware');

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let ioInstance = null;
let pubClient = null;
let subClient = null;

function extractAccessTokenFromSocket(socket) {
  const authToken = socket?.handshake?.auth?.token;
  if (typeof authToken === 'string' && authToken.trim()) {
    return authToken.trim();
  }

  const authHeader = socket?.handshake?.headers?.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    return token || null;
  }

  return null;
}

function createSocketAuthMiddleware({
  verifyToken = verifyAccessToken,
  findUserById = (userId) =>
    prisma.user.findUnique({
      where: { id: userId },
      select: SAFE_USER_SELECT,
    }),
} = {}) {
  return async (socket, next) => {
    try {
      const token = extractAccessTokenFromSocket(socket);
      if (!token) {
        return next(new Error('Authentication required.'));
      }

      let decoded;
      try {
        decoded = verifyToken(token);
      } catch (error) {
        if (error?.name === 'TokenExpiredError') {
          return next(new Error('Access token has expired.'));
        }
        return next(new Error('Invalid access token.'));
      }

      if (!decoded || typeof decoded.sub !== 'string' || !decoded.sub.trim()) {
        return next(new Error('Invalid access token.'));
      }

      const user = await findUserById(decoded.sub);
      if (!user) {
        return next(new Error('Authentication required.'));
      }

      // Store only minimal safe identity; never trust client-supplied user IDs or roles.
      socket.data.user = {
        id: user.id,
        name: user.name,
        role: user.role,
      };

      return next();
    } catch {
      return next(new Error('Authentication failed.'));
    }
  };
}

function registerSocketHandlers(
  io,
  {
    findMembership = (projectId, userId) =>
      prisma.projectMember.findUnique({
        where: {
          projectId_userId: { projectId, userId },
        },
        select: { id: true, role: true },
      }),
  } = {}
) {
  io.on('connection', (socket) => {
    const userId = socket?.data?.user?.id;
    if (!userId) {
      socket.disconnect(true);
      return;
    }

    socket.join(`user:${userId}`);

    socket.on('project:join', async (payload, ack) => {
      const reply = (body) => {
        if (typeof ack === 'function') {
          ack(body);
        }
      };

      const projectId =
        typeof payload?.projectId === 'string' ? payload.projectId.trim() : '';

      if (!UUID_REGEX.test(projectId)) {
        return reply({ ok: false, error: 'Invalid project ID.' });
      }

      try {
        // SUPER_ADMIN does not bypass project membership checks.
        const membership = await findMembership(projectId, userId);
        if (!membership) {
          return reply({ ok: false, error: 'Forbidden.' });
        }

        await socket.join(`project:${projectId}`);
        return reply({ ok: true, projectId });
      } catch {
        return reply({ ok: false, error: 'Unable to authorize project room.' });
      }
    });

    socket.on('project:leave', async (payload, ack) => {
      const reply = (body) => {
        if (typeof ack === 'function') {
          ack(body);
        }
      };

      const projectId =
        typeof payload?.projectId === 'string' ? payload.projectId.trim() : '';

      if (!UUID_REGEX.test(projectId)) {
        return reply({ ok: false, error: 'Invalid project ID.' });
      }

      await socket.leave(`project:${projectId}`);
      return reply({ ok: true, projectId });
    });
  });
}

/**
 * Initialize the Socket.IO server on top of an HTTP server.
 * Attaches the Redis adapter when REDIS_URL is configured.
 * @param {import('http').Server} httpServer
 * @param {object} [options]
 * @returns {Promise<Server>}
 */
async function initSocketServer(httpServer, options = {}) {
  if (ioInstance) {
    return ioInstance;
  }

  const {
    authOptions,
    handlerOptions,
    ...serverOptions
  } = options;

  const io = new Server(httpServer, {
    cors: {
      origin: env.clientOrigin,
      credentials: true,
    },
    ...serverOptions,
  });

  if (isRedisConfigured()) {
    pubClient = createRedisClient({ maxRetriesPerRequest: null });
    subClient = pubClient.duplicate();

    subClient.on('error', (err) => {
      const code = err?.code ? ` (${err.code})` : '';
      console.error(`[redis:socket-sub] Connection error${code}: ${err?.message || 'Unknown error'}`);
    });

    await Promise.all([pubClient.connect(), subClient.connect()]);
    io.adapter(createAdapter(pubClient, subClient));
  }

  io.use(createSocketAuthMiddleware(authOptions));
  registerSocketHandlers(io, handlerOptions);

  ioInstance = io;
  return ioInstance;
}

/**
 * Return the initialized Socket.IO server instance, or null if not started.
 * @returns {Server | null}
 */
function getSocketServer() {
  return ioInstance;
}

/**
 * Gracefully close the Socket.IO server and any attached Redis adapter clients.
 */
async function closeSocketServer() {
  const io = ioInstance;
  const pub = pubClient;
  const sub = subClient;

  ioInstance = null;
  pubClient = null;
  subClient = null;

  if (io) {
    await new Promise((resolve) => {
      io.close(() => resolve());
    });
  }

  await Promise.all([disconnectClient(pub), disconnectClient(sub)]);
}

module.exports = {
  UUID_REGEX,
  extractAccessTokenFromSocket,
  createSocketAuthMiddleware,
  registerSocketHandlers,
  initSocketServer,
  getSocketServer,
  closeSocketServer,
};
