const http = require('http');
const app = require('./app');
const env = require('./config/env');
const { prisma } = require('./config/prisma');
const { initSocketServer, closeSocketServer } = require('./config/socket');
const { closeSocketEmitter } = require('./config/redisEmitter');
const { closeWebhookQueue } = require('./queues/webhook.queue');

const server = http.createServer(app);
let isShuttingDown = false;

async function startServer() {
  await initSocketServer(server);

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(env.port, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  console.log(`DevOpsHub server listening on port ${env.port} (${env.nodeEnv})`);
}

async function shutdown(signal) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  console.log(`Received ${signal}. Shutting down gracefully...`);

  let exitCode = 0;

  try {
    await closeSocketServer();
  } catch (socketError) {
    console.error('Error closing Socket.IO server:', socketError);
    exitCode = 1;
  }

  try {
    await Promise.all([closeSocketEmitter(), closeWebhookQueue()]);
  } catch (redisError) {
    console.error('Error closing Redis infrastructure:', redisError);
    exitCode = 1;
  }

  await new Promise((resolve) => {
    server.close((closeError) => {
      if (closeError && closeError.code !== 'ERR_SERVER_NOT_RUNNING') {
        console.error('Error closing HTTP server:', closeError);
        exitCode = 1;
      }
      resolve();
    });
  });

  try {
    await prisma.$disconnect();
  } catch (disconnectError) {
    console.error('Error disconnecting Prisma client:', disconnectError);
    exitCode = 1;
  } finally {
    process.exitCode = exitCode;
  }
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error('Failed to start DevOpsHub server:', error);
    process.exit(1);
  });

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

module.exports = {
  server,
  startServer,
  shutdown,
};
