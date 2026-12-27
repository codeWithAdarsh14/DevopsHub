const env = require('../config/env');
const AppError = require('../utils/appError');
const { sendError } = require('../utils/apiResponse');

const PRISMA_ERROR_MAP = {
  P2002: {
    statusCode: 409,
    message: 'A record with this unique value already exists.',
  },
  P2025: {
    statusCode: 404,
    message: 'The requested record was not found.',
  },
  P2003: {
    statusCode: 409,
    message: 'Operation failed due to a related record conflict.',
  },
  P2028: {
    statusCode: 503,
    message: 'Database transaction timed out. Please retry.',
  },
};

function mapError(err) {
  if (err instanceof AppError) {
    return {
      statusCode: err.statusCode,
      message: err.message,
      errors: err.errors,
    };
  }

  if (err && err.name === 'PrismaClientInitializationError') {
    return {
      statusCode: 503,
      message: 'Database is temporarily unavailable. Please retry.',
      errors: null,
    };
  }

  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return {
      statusCode: 400,
      message: 'Invalid JSON payload.',
      errors: null,
    };
  }

  if (err && typeof err.code === 'string' && PRISMA_ERROR_MAP[err.code]) {
    return {
      ...PRISMA_ERROR_MAP[err.code],
      errors: null,
    };
  }

  const statusCode = err?.statusCode || 500;
  const message =
    statusCode >= 500 && env.nodeEnv === 'production'
      ? 'Internal Server Error'
      : err?.message || 'Internal Server Error';

  return {
    statusCode,
    message,
    errors: err?.errors ?? null,
  };
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  const { statusCode, message, errors } = mapError(err);

  if (statusCode >= 500) {
    console.error('[Error]', err);
  }

  return sendError(res, {
    statusCode,
    message,
    errors,
  });
}

module.exports = errorHandler;
module.exports.mapError = mapError;
