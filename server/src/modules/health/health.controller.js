const healthService = require('./health.service');
const { sendSuccess } = require('../../utils/apiResponse');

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

module.exports = {
  checkHealth,
};
