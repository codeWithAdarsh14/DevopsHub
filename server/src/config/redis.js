const Redis = require('ioredis');
const env = require('./env');

let sharedRedisClient = null;

/**
 * Check whether REDIS_URL is configured in the environment.
 * @returns {boolean}
 */
function isRedisConfigured() {
  return Boolean(env.redisUrl);
}

/**
 * Create a new ioredis client with safe defaults and error handling.
 * Never logs connection URIs or credentials.
 * @param {import('ioredis').RedisOptions} [options]
 * @returns {import('ioredis').Redis}
 */
function createRedisClient(options = {}) {
  const redisUrl = env.validateRedisConfig();

  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: true,
    ...options,
  });

  client.on('error', (err) => {
    const code = err?.code ? ` (${err.code})` : '';
    console.error(`[redis] Connection error${code}: ${err?.message || 'Unknown error'}`);
  });

  return client;
}

/**
 * Get or create the shared lazy singleton Redis client.
 * @returns {import('ioredis').Redis}
 */
function getRedisClient() {
  if (!sharedRedisClient) {
    sharedRedisClient = createRedisClient();
  }
  return sharedRedisClient;
}

/**
 * Gracefully close a Redis client instance.
 * @param {import('ioredis').Redis | null} client
 */
async function disconnectClient(client) {
  if (!client) {
    return;
  }
  try {
    if (client.status === 'ready' || client.status === 'connect' || client.status === 'connecting') {
      await client.quit();
    } else {
      client.disconnect();
    }
  } catch {
    client.disconnect();
  }
}

/**
 * Close the shared singleton Redis client if initialized.
 */
async function closeRedisClient() {
  if (!sharedRedisClient) {
    return;
  }
  const client = sharedRedisClient;
  sharedRedisClient = null;
  await disconnectClient(client);
}

module.exports = {
  isRedisConfigured,
  createRedisClient,
  getRedisClient,
  disconnectClient,
  closeRedisClient,
};
