const { PrismaClient } = require('@prisma/client');
const env = require('./env');

const globalForPrisma = globalThis;

function createPrismaClient() {
  return new PrismaClient({
    log: env.nodeEnv === 'development' ? ['warn', 'error'] : ['error'],
  });
}

const prisma = globalForPrisma.__prisma || createPrismaClient();

if (env.nodeEnv !== 'production') {
  globalForPrisma.__prisma = prisma;
}

async function connectDatabase() {
  env.validateDatabaseUrl();
  await prisma.$connect();
}

module.exports = {
  prisma,
  connectDatabase,
};
