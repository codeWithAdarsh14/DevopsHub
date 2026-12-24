const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../config/env');

const JWT_ALGORITHM = 'HS256';

function signAccessToken(payload) {
  env.validateAuthConfig();

  const claims = {
    sub: payload.sub,
  };

  return jwt.sign(claims, env.jwtAccessSecret, {
    algorithm: JWT_ALGORITHM,
    expiresIn: env.jwtAccessExpiresIn,
    issuer: env.jwtIssuer,
    audience: env.jwtAudience,
  });
}

function verifyAccessToken(token) {
  env.validateAuthConfig();

  return jwt.verify(token, env.jwtAccessSecret, {
    algorithms: [JWT_ALGORITHM],
    issuer: env.jwtIssuer,
    audience: env.jwtAudience,
  });
}

function generateRefreshToken() {
  return crypto.randomBytes(48).toString('base64url');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

module.exports = {
  JWT_ALGORITHM,
  signAccessToken,
  verifyAccessToken,
  generateRefreshToken,
  hashToken,
};
