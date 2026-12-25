const jwt = require('jsonwebtoken');
const env = require('./env');
const AppError = require('../utils/appError');

const GITHUB_API_BASE_URL = 'https://api.github.com';
const GITHUB_API_VERSION = '2022-11-28';
const GITHUB_APP_JWT_ALGORITHM = 'RS256';
const CLOCK_SKEW_SECONDS = 60;
const APP_JWT_TTL_SECONDS = 9 * 60; // GitHub allows max 10 minutes
const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000; // Refresh ~5 minutes early
const POSITIVE_INT_REGEX = /^\d+$/;

// In-memory only: installation tokens must never be persisted to PostgreSQL or logged.
const installationTokenCache = new Map();
const inFlightTokenRequests = new Map();

function normalizeInstallationId(installationId) {
  const value = String(installationId ?? '').trim();
  if (!POSITIVE_INT_REGEX.test(value) || BigInt(value) <= 0n) {
    throw new AppError('Invalid GitHub installation ID.', 400);
  }
  return value;
}

function generateAppJwt() {
  env.validateGitHubConfig();

  const nowSeconds = Math.floor(Date.now() / 1000);
  const payload = {
    iat: nowSeconds - CLOCK_SKEW_SECONDS,
    exp: nowSeconds + APP_JWT_TTL_SECONDS,
    iss: env.githubAppId,
  };

  return jwt.sign(payload, env.githubAppPrivateKey, {
    algorithm: GITHUB_APP_JWT_ALGORITHM,
  });
}

function isTokenUsable(entry, nowMs = Date.now()) {
  if (!entry || typeof entry.token !== 'string' || !Number.isFinite(entry.expiresAtMs)) {
    return false;
  }
  return entry.expiresAtMs - nowMs > TOKEN_REFRESH_BUFFER_MS;
}

function invalidateInstallationToken(installationId) {
  const key = normalizeInstallationId(installationId);
  installationTokenCache.delete(key);
  inFlightTokenRequests.delete(key);
}

function clearInstallationTokenCache() {
  installationTokenCache.clear();
  inFlightTokenRequests.clear();
}

async function fetchInstallationAccessToken(key, fetchImpl, nowMs) {
  const appJwt = generateAppJwt();
  const url = `${GITHUB_API_BASE_URL}/app/installations/${key}/access_tokens`;

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${appJwt}`,
        'X-GitHub-Api-Version': GITHUB_API_VERSION,
        'User-Agent': 'DevOpsHub-App',
      },
    });
  } catch {
    throw new AppError('Failed to reach GitHub API.', 502);
  }

  if (!response.ok) {
    if (response.status === 404) {
      throw new AppError('GitHub App installation not found.', 404);
    }
    if (response.status === 401 || response.status === 403) {
      throw new AppError('GitHub App authentication failed.', 502);
    }
    if (response.status === 429) {
      throw new AppError('GitHub API rate limit exceeded.', 429);
    }
    throw new AppError(
      `GitHub API request failed with status ${response.status}.`,
      502
    );
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new AppError('Invalid response received from GitHub API.', 502);
  }

  const token = typeof data?.token === 'string' ? data.token.trim() : '';
  const expiresAtMs = Date.parse(data?.expires_at);

  if (!token || !Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) {
    throw new AppError(
      'GitHub API returned an invalid or expired token response.',
      502
    );
  }

  return { token, expiresAtMs };
}

async function getInstallationAccessToken(
  installationId,
  { fetchImpl = globalThis.fetch, nowMs = Date.now() } = {}
) {
  const key = normalizeInstallationId(installationId);
  const cached = installationTokenCache.get(key);

  if (isTokenUsable(cached, nowMs)) {
    return cached.token;
  }

  const existingRequest = inFlightTokenRequests.get(key);
  if (existingRequest) {
    return existingRequest;
  }

  const requestPromise = fetchInstallationAccessToken(key, fetchImpl, nowMs)
    .then(({ token, expiresAtMs }) => {
      // Only populate cache if this request was not invalidated while in flight.
      if (inFlightTokenRequests.get(key) === requestPromise) {
        installationTokenCache.set(key, { token, expiresAtMs });
      }
      return token;
    })
    .finally(() => {
      if (inFlightTokenRequests.get(key) === requestPromise) {
        inFlightTokenRequests.delete(key);
      }
    });

  inFlightTokenRequests.set(key, requestPromise);
  return requestPromise;
}

module.exports = {
  GITHUB_APP_JWT_ALGORITHM,
  TOKEN_REFRESH_BUFFER_MS,
  generateAppJwt,
  getInstallationAccessToken,
  invalidateInstallationToken,
  clearInstallationTokenCache,
};
