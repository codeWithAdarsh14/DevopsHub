const path = require('path');
const crypto = require('crypto');
const dotenv = require('dotenv');

dotenv.config({
  path: path.resolve(__dirname, '../../.env'),
});

const MIN_JWT_SECRET_LENGTH = 32;
const POSITIVE_INT_REGEX = /^\d+$/;

function normalizePrivateKey(rawKey) {
  if (!rawKey || typeof rawKey !== 'string') {
    return '';
  }
  return rawKey.trim().replace(/\\n/g, '\n');
}

function parseBooleanEnv(rawValue, defaultValue = false) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return defaultValue;
  }
  const normalized = String(rawValue).trim().toLowerCase();
  if (normalized === 'true') {
    return true;
  }
  if (normalized === 'false') {
    return false;
  }
  throw new Error(
    `Invalid boolean environment variable value "${String(rawValue).trim()}". Expected "true" or "false".`
  );
}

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
  githubAppId: (process.env.GITHUB_APP_ID || '').trim(),
  githubAppSlug: (process.env.GITHUB_APP_SLUG || '').trim(),
  githubAppPrivateKey: normalizePrivateKey(process.env.GITHUB_APP_PRIVATE_KEY),
  githubWebhookSecret: (process.env.GITHUB_WEBHOOK_SECRET || '').trim(),
  redisUrl: (process.env.REDIS_URL || '').trim(),
  enableWebhookQueue: parseBooleanEnv(process.env.ENABLE_WEBHOOK_QUEUE, false),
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
  validateGitHubConfig() {
    if (!this.githubAppId) {
      throw new Error(
        'GITHUB_APP_ID environment variable is required for GitHub App integration.'
      );
    }
    if (!POSITIVE_INT_REGEX.test(this.githubAppId) || BigInt(this.githubAppId) <= 0n) {
      throw new Error('GITHUB_APP_ID must be a positive integer.');
    }
    if (!this.githubAppSlug) {
      throw new Error(
        'GITHUB_APP_SLUG environment variable is required for GitHub App integration.'
      );
    }
    if (!this.githubAppPrivateKey) {
      throw new Error(
        'GITHUB_APP_PRIVATE_KEY environment variable is required for GitHub App integration.'
      );
    }
    try {
      const keyObject = crypto.createPrivateKey(this.githubAppPrivateKey);
      if (keyObject.type !== 'private' || keyObject.asymmetricKeyType !== 'rsa') {
        throw new Error('Unsupported key type.');
      }
    } catch {
      throw new Error(
        'GITHUB_APP_PRIVATE_KEY must be a valid PEM-encoded RSA private key.'
      );
    }
    if (!this.githubWebhookSecret) {
      throw new Error(
        'GITHUB_WEBHOOK_SECRET environment variable is required for GitHub App integration.'
      );
    }
  },
  validateRedisConfig() {
    if (!this.redisUrl) {
      throw new Error(
        'REDIS_URL environment variable is required when Redis features are enabled.'
      );
    }
    let parsed;
    try {
      parsed = new URL(this.redisUrl);
    } catch {
      throw new Error('REDIS_URL must be a valid Redis connection URI.');
    }
    if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
      throw new Error('REDIS_URL must use redis:// or rediss:// protocol.');
    }
    return this.redisUrl;
  },
};

module.exports = env;
module.exports.normalizeOrigin = normalizeOrigin;
module.exports.normalizePrivateKey = normalizePrivateKey;
