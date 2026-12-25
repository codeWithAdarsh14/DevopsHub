const { rateLimit } = require('express-rate-limit');
const { sendError } = require('../utils/apiResponse');

// All rate-limit windows are strictly 8 minutes (480,000 ms).
// NOTE: In-memory store is suitable only for single-instance development.
// Distributed production deployments require a shared store (e.g., Redis).
const RATE_LIMIT_WINDOW_MS = 8 * 60 * 1000;

const HEALTH_PATHS = new Set([
  '/health',
  '/health/',
  '/health/ready',
  '/health/ready/',
]);

function createRateLimiter({
  max,
  message,
  skipSuccessfulRequests = false,
  skip = undefined,
}) {
  return rateLimit({
    windowMs: RATE_LIMIT_WINDOW_MS,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests,
    skip,
    handler: (req, res) => {
      return sendError(res, {
        statusCode: 429,
        message,
      });
    },
  });
}

const generalApiLimiter = createRateLimiter({
  max: 100,
  message: 'Too many requests. Please try again later.',
  skip: (req) => HEALTH_PATHS.has(req.path),
});

const registerLimiter = createRateLimiter({
  max: 5,
  message: 'Too many registration attempts. Please try again later.',
});

const loginLimiter = createRateLimiter({
  max: 5,
  message: 'Too many failed login attempts. Please try again later.',
  skipSuccessfulRequests: true,
});

const refreshLimiter = createRateLimiter({
  max: 10,
  message: 'Too many token refresh requests. Please try again later.',
});

const webhookLimiter = createRateLimiter({
  max: 120,
  message: 'Too many webhook requests. Please try again later.',
});

module.exports = {
  RATE_LIMIT_WINDOW_MS,
  generalApiLimiter,
  registerLimiter,
  loginLimiter,
  refreshLimiter,
  webhookLimiter,
};
