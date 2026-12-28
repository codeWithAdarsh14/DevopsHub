const path = require('path');
const crypto = require('crypto');
const dotenv = require('dotenv');

dotenv.config({
  path: path.resolve(__dirname, '../../.env'),
});

const MIN_JWT_SECRET_LENGTH = 32;
const POSITIVE_INT_REGEX = /^\d+$/;

const BASE64_PREFIX_REGEX = /^base64:/i;
const VALID_BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

function stripWrappingQuotes(value) {
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1).trim();
  }
  return value;
}

function normalizePrivateKey(rawKey) {
  if (!rawKey || typeof rawKey !== 'string') {
    return '';
  }

  let normalized = stripWrappingQuotes(rawKey.trim());
  if (!normalized) {
    return '';
  }

  if (BASE64_PREFIX_REGEX.test(normalized)) {
    const encoded = normalized.replace(BASE64_PREFIX_REGEX, '').replace(/\s+/g, '');
    if (!encoded || encoded.length % 4 !== 0 || !VALID_BASE64_REGEX.test(encoded)) {
      return '';
    }
    normalized = Buffer.from(encoded, 'base64').toString('utf8').trim();
  }

  return normalized
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
}

function diagnoseGitHubPrivateKey(rawKey = process.env.GITHUB_APP_PRIVATE_KEY) {
  const exists = typeof rawKey === 'string' && rawKey.length > 0;
  const trimmed = exists ? rawKey.trim() : '';
  const hasWrappingQuotes =
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")));
  const unwrapped = stripWrappingQuotes(trimmed);
  const hasBase64Prefix = BASE64_PREFIX_REGEX.test(unwrapped);
  const hasEscapedNewlines = /\\r\\n|\\n|\\r/.test(unwrapped);
  const hasActualNewlines = /\r|\n/.test(unwrapped);

  let base64DecodedOk = null;
  if (hasBase64Prefix) {
    const encoded = unwrapped.replace(BASE64_PREFIX_REGEX, '').replace(/\s+/g, '');
    base64DecodedOk = Boolean(
      encoded && encoded.length % 4 === 0 && VALID_BASE64_REGEX.test(encoded)
    );
  }

  const normalized = normalizePrivateKey(rawKey);
  const hasPemHeader = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(normalized);
  const hasPemFooter = /-----END [A-Z0-9 ]*PRIVATE KEY-----/.test(normalized);

  let cryptoValid = false;
  let keyType = null;
  let asymmetricKeyType = null;
  let errorName = null;

  if (normalized) {
    try {
      const keyObject = crypto.createPrivateKey(normalized);
      keyType = keyObject.type || null;
      asymmetricKeyType = keyObject.asymmetricKeyType || null;
      cryptoValid = keyType === 'private' && asymmetricKeyType === 'rsa';
    } catch (error) {
      errorName = error?.code || error?.name || 'Error';
    }
  }

  return {
    exists,
    rawLength: exists ? rawKey.length : 0,
    hasWrappingQuotes,
    hasBase64Prefix,
    hasEscapedNewlines,
    hasActualNewlines,
    base64DecodedOk,
    normalizedLength: normalized.length,
    hasPemHeader,
    hasPemFooter,
    cryptoValid,
    keyType,
    asymmetricKeyType,
    errorName,
  };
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
  debugGitHubKeyDiagnostics: parseBooleanEnv(
    process.env.DEBUG_GITHUB_KEY_DIAGNOSTICS,
    false
  ),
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
    const missing = [];
    if (!this.githubAppId) missing.push('GITHUB_APP_ID');
    if (!this.githubAppSlug) missing.push('GITHUB_APP_SLUG');
    if (!this.githubAppPrivateKey) missing.push('GITHUB_APP_PRIVATE_KEY');
    if (!this.githubWebhookSecret) missing.push('GITHUB_WEBHOOK_SECRET');

    if (missing.length > 0) {
      if (this.debugGitHubKeyDiagnostics && missing.includes('GITHUB_APP_PRIVATE_KEY')) {
        console.info(
          '[GitHubKeyDiag]',
          JSON.stringify(diagnoseGitHubPrivateKey(process.env.GITHUB_APP_PRIVATE_KEY))
        );
      }
      throw new Error(
        `Missing required GitHub App environment variable(s): ${missing.join(', ')}.`
      );
    }
    if (!POSITIVE_INT_REGEX.test(this.githubAppId) || BigInt(this.githubAppId) <= 0n) {
      throw new Error('GITHUB_APP_ID must be a positive integer.');
    }
    try {
      const keyObject = crypto.createPrivateKey(this.githubAppPrivateKey);
      if (keyObject.type !== 'private' || keyObject.asymmetricKeyType !== 'rsa') {
        throw new Error('Unsupported key type.');
      }
    } catch {
      if (this.debugGitHubKeyDiagnostics) {
        console.info(
          '[GitHubKeyDiag]',
          JSON.stringify(diagnoseGitHubPrivateKey(process.env.GITHUB_APP_PRIVATE_KEY))
        );
      }
      throw new Error(
        'GITHUB_APP_PRIVATE_KEY must be a valid PEM-encoded RSA private key (supports multiline PEM, escaped \\n/\\r\\n, or base64:<encoded>).'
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
module.exports.diagnoseGitHubPrivateKey = diagnoseGitHubPrivateKey;
