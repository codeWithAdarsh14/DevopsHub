const { sendError } = require('../utils/apiResponse');

/**
 * Creates middleware to validate request body, params, and/or query.
 * Each validator function receives the corresponding request object
 * and returns either:
 *   - null / undefined / true when valid
 *   - an array or object of validation errors when invalid
 *   - { errors, value } to optionally replace the sanitized value
 */
function validateRequest(validators = {}) {
  const targets = ['body', 'params', 'query'];

  return (req, res, next) => {
    const errors = {};

    for (const target of targets) {
      const validator = validators[target];
      if (typeof validator !== 'function') {
        continue;
      }

      const result = validator(req[target], req);

      if (result === null || result === undefined || result === true) {
        continue;
      }

      if (result === false) {
        errors[target] = [`Invalid request ${target}`];
        continue;
      }

      if (typeof result === 'object' && 'errors' in result) {
        if (result.errors) {
          errors[target] = result.errors;
        } else if ('value' in result) {
          req[target] = result.value;
        }
        continue;
      }

      errors[target] = result;
    }

    if (Object.keys(errors).length > 0) {
      return sendError(res, {
        statusCode: 400,
        message: 'Validation failed',
        errors,
      });
    }

    return next();
  };
}

module.exports = validateRequest;
