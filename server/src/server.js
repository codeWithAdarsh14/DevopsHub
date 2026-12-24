const app = require('./app');
const env = require('./config/env');
const { prisma } = require('./config/prisma');

const server = app.listen(env.port, () => {
  console.log(`DevOpsHub server listening on port ${env.port} (${env.nodeEnv})`);
});

let isShuttingDown = false;

async function shutdown(signal) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  console.log(`Received ${signal}. Shutting down gracefully...`);

  server.close(async (closeError) => {
    let exitCode = 0;

    if (closeError) {
      console.error('Error closing HTTP server:', closeError);
      exitCode = 1;
    }

    try {
      await prisma.$disconnect();
    } catch (disconnectError) {
      console.error('Error disconnecting Prisma client:', disconnectError);
      exitCode = 1;
    } finally {
      process.exitCode = exitCode;
    }
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
