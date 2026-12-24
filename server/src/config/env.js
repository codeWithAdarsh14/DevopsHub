const path = require('path');
const dotenv = require('dotenv');

dotenv.config({
  path: path.resolve(__dirname, '../../.env'),
});

const MIN_JWT_SECRET_LENGTH = 32;

function normalizeOrigin(rawOrigin) {
  const trimmed = String(rawOrigin || '').trim().replace(/\/+$/, '');
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`CLIENT_ORIGIN must use http or https protocol: ${trimmed}`);
    }
    return parsed.origin;
  } catch (error) {
    throw new Error(`Invalid CLIENT_ORIGIN value "${trimmed}": ${error.message}`);
  }
}

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 5000,
  clientOrigin: normalizeOrigin(
    process.env.CLIENT_ORIGIN ||
      process.env.CLIENT_URL ||
      'http://localhost:5173'
  ),
  databaseUrl: process.env.DATABASE_URL || '',
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET || '',
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
  jwtIssuer: process.env.JWT_ISSUER || 'devopshub-api',
  jwtAudience: process.env.JWT_AUDIENCE || 'devopshub-client',
  refreshTokenExpiresDays: Number(process.env.REFRESH_TOKEN_EXPIRES_DAYS) || 7,
  bcryptSaltRounds: Number(process.env.BCRYPT_SALT_ROUNDS) || 12,
  validateDatabaseUrl() {
    if (!this.databaseUrl) {
      throw new Error(
        'DATABASE_URL environment variable is required to initialize the database.'
      );
    }
    return this.databaseUrl;
  },
  validateAuthConfig() {
    if (!this.jwtAccessSecret) {
      throw new Error(
        'JWT_ACCESS_SECRET environment variable is required to initialize authentication.'
      );
    }
    if (this.jwtAccessSecret.length < MIN_JWT_SECRET_LENGTH) {
      throw new Error(
        `JWT_ACCESS_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters long.`
      );
    }
    if (!Number.isInteger(this.bcryptSaltRounds) || this.bcryptSaltRounds < 10) {
      throw new Error('BCRYPT_SALT_ROUNDS must be an integer >= 10.');
    }
    if (
      !Number.isFinite(this.refreshTokenExpiresDays) ||
      this.refreshTokenExpiresDays <= 0
    ) {
      throw new Error('REFRESH_TOKEN_EXPIRES_DAYS must be a positive number.');
    }
  },
};

module.exports = env;
module.exports.normalizeOrigin = normalizeOrigin;
