const env = require('../../config/env');

function getHealthStatus() {
  return {
    status: 'ok',
    environment: env.nodeEnv,
    timestamp: new Date().toISOString(),
  };
}

module.exports = {
  getHealthStatus,
};
