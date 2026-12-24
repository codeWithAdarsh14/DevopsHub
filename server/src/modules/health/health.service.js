const env = require('../../config/env');
const { prisma } = require('../../config/prisma');

function getHealthStatus() {
  return {
    status: 'ok',
    environment: env.nodeEnv,
    timestamp: new Date().toISOString(),
  };
}

async function checkDatabaseReadiness() {
  const timestamp = new Date().toISOString();

  try {
    env.validateDatabaseUrl();
    await prisma.$queryRaw`SELECT 1`;
    return {
      ready: true,
      data: {
        status: 'ready',
        database: 'connected',
        environment: env.nodeEnv,
        timestamp,
      },
    };
  } catch (error) {
    return {
      ready: false,
      error,
      data: {
        status: 'not_ready',
        database: 'disconnected',
        environment: env.nodeEnv,
        timestamp,
      },
    };
  }
}

module.exports = {
  getHealthStatus,
  checkDatabaseReadiness,
};
