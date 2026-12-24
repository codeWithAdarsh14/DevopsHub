const healthService = require('./health.service');
const { sendSuccess, sendError } = require('../../utils/apiResponse');

function checkHealth(req, res, next) {
  try {
    const status = healthService.getHealthStatus();
    return sendSuccess(res, {
      message: 'DevOpsHub API is healthy',
      data: status,
    });
  } catch (error) {
    return next(error);
  }
}

async function checkReadiness(req, res, next) {
  try {
    const result = await healthService.checkDatabaseReadiness();

    if (result.ready) {
      return sendSuccess(res, {
        message: 'DevOpsHub API is ready',
        data: result.data,
      });
    }

    console.error('[Readiness Check] Database unavailable:', result.error?.message || result.error);

    return sendError(res, {
      statusCode: 503,
      message: 'Database is unavailable',
      errors: result.data,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  checkHealth,
  checkReadiness,
};
