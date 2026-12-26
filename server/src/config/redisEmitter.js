const { Emitter } = require('@socket.io/redis-emitter');
const { createRedisClient, disconnectClient } = require('./redis');

let emitterInstance = null;
let emitterRedisClient = null;

/**
 * Get or create the Socket.IO Redis Emitter for publishing events from workers
 * or background processes without a direct Socket.IO server instance.
 * @returns {Emitter}
 */
function getSocketEmitter() {
  if (!emitterInstance) {
    emitterRedisClient = createRedisClient({ maxRetriesPerRequest: null });
    emitterInstance = new Emitter(emitterRedisClient);
  }
  return emitterInstance;
}

/**
 * Gracefully close the Redis Emitter client if initialized.
 */
async function closeSocketEmitter() {
  const client = emitterRedisClient;
  emitterInstance = null;
  emitterRedisClient = null;

  if (client) {
    await disconnectClient(client);
  }
}

module.exports = {
  getSocketEmitter,
  closeSocketEmitter,
};
