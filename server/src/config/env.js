const path = require('path');
const dotenv = require('dotenv');

dotenv.config({
  path: path.resolve(__dirname, '../../.env'),
});

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 5000,
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  databaseUrl: process.env.DATABASE_URL || '',
  validateDatabaseUrl() {
    if (!this.databaseUrl) {
      throw new Error(
        'DATABASE_URL environment variable is required to initialize the database.'
      );
    }
    return this.databaseUrl;
  },
};

module.exports = env;
