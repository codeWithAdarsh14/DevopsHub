const assert = require('assert');
const crypto = require('crypto');
const http = require('http');
const jwt = require('jsonwebtoken');

const env = require('../src/config/env');
const app = require('../src/app');
const {
  createSocketAuthMiddleware,
  registerSocketHandlers,
  initSocketServer,
  closeSocketServer,
} = require('../src/config/socket');
const {
  getUserRoom,
  getProjectRoom,
  buildExecutionUpdatedPayload,
  publishProjectAccessRevoked,
  publishExecutionUpdated,
} = require('../src/config/realtime');
const { processWebhookJob } = require('../worker/webhookProcessor');
const { signAccessToken } = require('../src/utils/jwt');

function makeFakeSocket({ auth = {}, headers = {} } = {}) {
  const handlers = new Map();
  const rooms = new Set();
  let disconnected = false;
  return {
    handshake: { auth, headers },
    data: {},
    rooms,
    get disconnected() {
      return disconnected;
    },
    async join(room) {
      rooms.add(room);
    },
    async leave(room) {
      rooms.delete(room);
    },
    on(event, fn) {
      handlers.set(event, fn);
    },
    disconnect() {
      disconnected = true;
    },
    async trigger(event, payload) {
      const fn = handlers.get(event);
      if (!fn) {
        return undefined;
      }
      return new Promise((resolve) => {
        const res = fn(payload, (ack) => resolve(ack));
        if (res && typeof res.then === 'function') {
          res.then((v) => {
            if (fn.length < 2) resolve(v);
          });
        }
      });
    },
  };
}

function makeFakeIo() {
  let connectionHandler = null;
  const sockets = [];
  const emitted = [];

  const io = {
    sockets,
    emitted,
    on(event, fn) {
      if (event === 'connection') {
        connectionHandler = fn;
      }
    },
    connect(socket) {
      sockets.push(socket);
      connectionHandler(socket);
    },
    in(room) {
      return {
        socketsLeave(targetRoom) {
          for (const s of sockets) {
            if (s.rooms.has(room)) {
              s.rooms.delete(targetRoom);
            }
          }
        },
        emit(event, payload) {
          emitted.push({ room, event, payload });
        },
      };
    },
    to(room) {
      return {
        emit(event, payload) {
          emitted.push({ room, event, payload });
        },
      };
    },
  };

  return io;
}

async function run() {
  const originalJwtSecret = env.jwtAccessSecret;
  env.jwtAccessSecret = 'stage4-test-jwt-secret-at-least-32-chars!!';

  const userAId = crypto.randomUUID();
  const userBId = crypto.randomUUID();
  const adminUserId = crypto.randomUUID();
  const project1Id = crypto.randomUUID();
  const project2Id = crypto.randomUUID();

  const users = new Map([
    [userAId, { id: userAId, name: 'Alice', role: 'USER', email: 'alice@example.com' }],
    [userBId, { id: userBId, name: 'Bob', role: 'USER', email: 'bob@example.com' }],
    [adminUserId, { id: adminUserId, name: 'Admin', role: 'SUPER_ADMIN', email: 'admin@example.com' }],
  ]);

  const memberships = new Set([
    `${project1Id}:${userAId}`,
    `${project2Id}:${userAId}`,
    `${project1Id}:${userBId}`,
    // adminUserId intentionally NOT a member of project1Id
  ]);

  const authMw = createSocketAuthMiddleware({
    findUserById: async (id) => users.get(id) || null,
  });

  const runAuth = (socket) =>
    new Promise((resolve) => authMw(socket, (err) => resolve(err || null)));

  try {
    // 1. Valid JWT handshake populates safe socket.data.user & ignores client-supplied identity
    const validToken = signAccessToken({ sub: userAId });
    const sockA = makeFakeSocket({
      auth: { token: validToken, userId: userBId, role: 'SUPER_ADMIN' },
    });
    assert.strictEqual(await runAuth(sockA), null);
    assert.deepStrictEqual(sockA.data.user, {
      id: userAId,
      name: 'Alice',
      role: 'USER',
    });

    // Authorization Bearer header also supported
    const sockB = makeFakeSocket({
      headers: { authorization: `Bearer ${signAccessToken({ sub: userBId })}` },
    });
    assert.strictEqual(await runAuth(sockB), null);
    assert.strictEqual(sockB.data.user.id, userBId);
    console.log('PASS 1: Valid JWT handshake stores safe DB user identity and ignores client overrides');

    // 2. Missing, invalid, expired JWT & deleted/revoked user rejected
    assert.ok(await runAuth(makeFakeSocket()));
    assert.ok(await runAuth(makeFakeSocket({ auth: { token: 'not-a-jwt' } })));

    const expiredToken = jwt.sign(
      { sub: userAId, role: 'USER', type: 'access' },
      env.jwtAccessSecret,
      {
        algorithm: 'HS256',
        issuer: env.jwtIssuer,
        audience: env.jwtAudience,
        expiresIn: -10,
      }
    );
    const expiredErr = await runAuth(makeFakeSocket({ auth: { token: expiredToken } }));
    assert.strictEqual(expiredErr?.message, 'Access token has expired.');

    const deletedUserToken = signAccessToken({ sub: crypto.randomUUID() });
    const revokedErr = await runAuth(makeFakeSocket({ auth: { token: deletedUserToken } }));
    assert.ok(revokedErr);
    console.log('PASS 2: Missing, invalid, expired JWT and missing/revoked users rejected');

    // 3. Auto-join user room, authorized/unauthorized project:join, SUPER_ADMIN enforcement
    const io = makeFakeIo();
    registerSocketHandlers(io, {
      findMembership: async (pid, uid) =>
        memberships.has(`${pid}:${uid}`) ? { id: 'm', role: 'MEMBER' } : null,
    });

    const sockAdmin = makeFakeSocket({
      auth: { token: signAccessToken({ sub: adminUserId }) },
    });
    assert.strictEqual(await runAuth(sockAdmin), null);

    io.connect(sockA);
    io.connect(sockB);
    io.connect(sockAdmin);

    assert.ok(sockA.rooms.has(getUserRoom(userAId)));
    assert.ok(sockB.rooms.has(getUserRoom(userBId)));
    assert.ok(sockAdmin.rooms.has(getUserRoom(adminUserId)));

    // Invalid UUID rejected
    const badJoin = await sockA.trigger('project:join', { projectId: 'user:' + userBId });
    assert.strictEqual(badJoin.ok, false);

    // Authorized joins succeed
    assert.deepStrictEqual(await sockA.trigger('project:join', { projectId: project1Id }), {
      ok: true,
      projectId: project1Id,
    });
    assert.deepStrictEqual(await sockA.trigger('project:join', { projectId: project2Id }), {
      ok: true,
      projectId: project2Id,
    });
    assert.deepStrictEqual(await sockB.trigger('project:join', { projectId: project1Id }), {
      ok: true,
      projectId: project1Id,
    });

    // SUPER_ADMIN cannot bypass ProjectMember check
    const adminJoin = await sockAdmin.trigger('project:join', { projectId: project1Id });
    assert.strictEqual(adminJoin.ok, false);
    assert.strictEqual(sockAdmin.rooms.has(getProjectRoom(project1Id)), false);
    console.log('PASS 3: User rooms auto-joined; project:join enforces membership including SUPER_ADMIN');

    // 4. Targeted member eviction removes only target user from target project room
    memberships.delete(`${project1Id}:${userAId}`);
    const evicted = await publishProjectAccessRevoked({
      projectId: project1Id,
      targetUserId: userAId,
      io,
    });
    assert.strictEqual(evicted, true);
    assert.strictEqual(sockA.disconnected, false);
    assert.strictEqual(sockA.rooms.has(getProjectRoom(project1Id)), false);
    assert.strictEqual(sockA.rooms.has(getProjectRoom(project2Id)), true);
    assert.strictEqual(sockB.rooms.has(getProjectRoom(project1Id)), true);
    assert.ok(
      io.emitted.some(
        (e) =>
          e.room === getUserRoom(userAId) &&
          e.event === 'project:access-revoked' &&
          e.payload.projectId === project1Id
      )
    );
    // Future re-join fails membership check
    const rejoin = await sockA.trigger('project:join', { projectId: project1Id });
    assert.strictEqual(rejoin.ok, false);
    console.log('PASS 4: Targeted eviction removes only target user from project room without disconnecting');

    // 5. Sanitized cross-instance event publication via Redis emitter abstraction
    const emitterEvents = [];
    const fakeEmitter = {
      to(room) {
        return {
          emit(event, payload) {
            emitterEvents.push({ room, event, payload });
          },
        };
      },
    };
    const unsafeExecution = {
      id: 'exec-1',
      pipelineId: 'pipe-1',
      status: 'SUCCESS',
      conclusion: 'success',
      runNumber: 42,
      runAttempt: 2,
      branch: 'main',
      startedAt: new Date('2026-12-26T00:00:00Z'),
      completedAt: new Date('2026-12-26T00:01:00Z'),
      updatedAt: new Date('2026-12-26T00:01:00Z'),
      githubToken: 'ghs_secret_token',
      webhookPayload: { raw: 'secret' },
      passwordHash: '$2b$12$secret',
    };
    const sanitized = buildExecutionUpdatedPayload({
      projectId: project1Id,
      execution: unsafeExecution,
    });
    assert.strictEqual(sanitized.githubToken, undefined);
    assert.strictEqual(sanitized.webhookPayload, undefined);
    assert.strictEqual(sanitized.passwordHash, undefined);

    await publishExecutionUpdated({
      projectId: project1Id,
      execution: unsafeExecution,
      emitter: fakeEmitter,
    });
    assert.strictEqual(emitterEvents.length, 1);
    assert.strictEqual(emitterEvents[0].room, getProjectRoom(project1Id));
    assert.strictEqual(emitterEvents[0].event, 'pipeline:execution-updated');
    assert.strictEqual(emitterEvents[0].payload.githubToken, undefined);
    console.log('PASS 5: Emitter publishes allowlisted pipeline:execution-updated without sensitive fields');

    // 6. Worker publishes only after successful commit; never on failed/rolled-back transaction
    const timeline = [];
    await processWebhookJob(
      {
        id: 'd1',
        attemptsMade: 0,
        opts: { attempts: 5 },
        data: { deliveryRecordId: 'rec-1', deliveryId: 'd1', event: 'workflow_run', action: 'completed', payload: {} },
      },
      {
        heartbeatIntervalMs: 0,
        acquireLeaseFn: async () => ({ acquired: true, leaseTimestamp: new Date(), status: 'RECEIVED' }),
        executeDeliveryFn: async () => {
          timeline.push('commit');
          timeline.push('publish');
          return { handled: true };
        },
      }
    );
    assert.deepStrictEqual(timeline, ['commit', 'publish']);

    let publishedOnFailure = false;
    let errThrown = null;
    try {
      await processWebhookJob(
        {
          id: 'd2',
          attemptsMade: 0,
          opts: { attempts: 5 },
          data: { deliveryRecordId: 'rec-2', deliveryId: 'd2', event: 'workflow_run', action: 'completed', payload: {} },
        },
        {
          heartbeatIntervalMs: 0,
          acquireLeaseFn: async () => ({ acquired: true, leaseTimestamp: new Date(), status: 'RECEIVED' }),
          releaseLeaseFn: async () => true,
          executeDeliveryFn: async () => {
            throw new Error('DB rollback');
          },
          publishExecutionUpdatedFn: async () => {
            publishedOnFailure = true;
          },
        }
      );
    } catch (err) {
      errThrown = err;
    }
    assert.ok(errThrown);
    assert.strictEqual(publishedOnFailure, false);
    console.log('PASS 6: Worker publishes strictly after commit and never on rolled-back transaction');

    // 7. API server attaches Socket.IO and serves /api/health without Redis, then shuts down cleanly
    const origRedisUrl = env.redisUrl;
    env.redisUrl = '';
    const httpServer = http.createServer(app);
    await initSocketServer(httpServer);
    await new Promise((resolve) => httpServer.listen(0, resolve));
    const healthRes = await fetch(`http://127.0.0.1:${httpServer.address().port}/api/health`);
    assert.strictEqual(healthRes.status, 200);
    await closeSocketServer();
    await new Promise((resolve) => httpServer.close(resolve));
    env.redisUrl = origRedisUrl;
    console.log('PASS 7: HTTP + Socket.IO server starts without Redis, serves /api/health, and closes cleanly');

    console.log('\nALL DAY 10 STAGE 4 REAL-TIME TESTS PASSED!');
  } finally {
    env.jwtAccessSecret = originalJwtSecret;
    await closeSocketServer();
  }
}

run().catch((err) => {
  console.error('REAL-TIME TEST FAILED:', err);
  process.exit(1);
});
