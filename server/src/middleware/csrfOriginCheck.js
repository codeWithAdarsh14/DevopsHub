const env = require('../config/env');
const AppError = require('../utils/appError');

function getOriginFromReferer(referer) {
  if (!referer) {
    return null;
  }
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

function csrfOriginCheck(req, res, next) {
  const allowedOrigin = env.clientOrigin;
  const originHeader = req.headers.origin;
  const refererHeader = req.headers.referer;

  if (originHeader) {
    if (originHeader !== allowedOrigin) {
      return next(new AppError('Cross-origin request blocked.', 403));
    }
    return next();
  }

  if (refererHeader) {
    const refererOrigin = getOriginFromReferer(refererHeader);
    if (!refererOrigin) {
      return next(new AppError('Invalid Referer header.', 403));
    }
    if (refererOrigin !== allowedOrigin) {
      return next(new AppError('Cross-origin request blocked.', 403));
    }
    return next();
  }

  if (env.nodeEnv === 'production') {
    return next(new AppError('Origin header is required.', 403));
  }

  return next();
}

module.exports = csrfOriginCheck;
