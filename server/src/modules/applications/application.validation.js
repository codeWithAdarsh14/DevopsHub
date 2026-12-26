const { parseAndValidateHttpUrl } = require('./healthCheck.util');

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VALID_ENVIRONMENT_TYPES = new Set([
  'DEVELOPMENT',
  'STAGING',
  'PRODUCTION',
]);
const FORBIDDEN_ENV_HEALTH_FIELDS = [
  'lastHealthStatus',
  'lastHealthCheckedAt',
  'lastHealthStatusCode',
];

function validateApplicationIdParams(params) {
  const errors = [];
  if (!UUID_REGEX.test(params?.projectId || '')) {
    errors.push({ field: 'projectId', message: 'Valid projectId UUID is required.' });
  }
  if (!UUID_REGEX.test(params?.applicationId || '')) {
    errors.push({
      field: 'applicationId',
      message: 'Valid applicationId UUID is required.',
    });
  }
  return errors.length > 0 ? errors : null;
}

function validateEnvironmentIdParams(params) {
  const errors = validateApplicationIdParams(params) || [];
  if (!UUID_REGEX.test(params?.environmentId || '')) {
    errors.push({
      field: 'environmentId',
      message: 'Valid environmentId UUID is required.',
    });
  }
  return errors.length > 0 ? errors : null;
}

function validateCreateApplicationBody(body) {
  const errors = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return [{ field: 'body', message: 'Request body must be a JSON object.' }];
  }

  if (Object.prototype.hasOwnProperty.call(body, 'projectId')) {
    errors.push({
      field: 'projectId',
      message: 'projectId cannot be supplied in the request body.',
    });
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 100) {
    errors.push({
      field: 'name',
      message: 'name is required and must be between 1 and 100 characters.',
    });
  }

  const slug = typeof body.slug === 'string' ? body.slug.trim() : '';
  if (!slug || slug.length > 64 || !SLUG_REGEX.test(slug)) {
    errors.push({
      field: 'slug',
      message: 'slug is required (lowercase alphanumeric and hyphens, max 64 chars).',
    });
  }

  if (body.description !== undefined && body.description !== null) {
    if (typeof body.description !== 'string' || body.description.trim().length > 500) {
      errors.push({
        field: 'description',
        message: 'description must be a string up to 500 characters.',
      });
    }
  }

  return errors.length > 0 ? errors : null;
}

function validateUpdateApplicationBody(body) {
  const errors = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return [{ field: 'body', message: 'Request body must be a JSON object.' }];
  }

  if (
    Object.prototype.hasOwnProperty.call(body, 'projectId') ||
    Object.prototype.hasOwnProperty.call(body, 'slug')
  ) {
    errors.push({
      field: 'body',
      message: 'projectId and slug cannot be modified.',
    });
  }

  const hasName = Object.prototype.hasOwnProperty.call(body, 'name');
  const hasDescription = Object.prototype.hasOwnProperty.call(body, 'description');
  const hasIsActive = Object.prototype.hasOwnProperty.call(body, 'isActive');

  if (!hasName && !hasDescription && !hasIsActive) {
    errors.push({
      field: 'body',
      message: 'At least one updatable field (name, description, isActive) is required.',
    });
  }

  if (hasName) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 100) {
      errors.push({
        field: 'name',
        message: 'name must be between 1 and 100 characters.',
      });
    }
  }

  if (hasDescription && body.description !== null) {
    if (typeof body.description !== 'string' || body.description.trim().length > 500) {
      errors.push({
        field: 'description',
        message: 'description must be a string up to 500 characters or null.',
      });
    }
  }

  if (hasIsActive && typeof body.isActive !== 'boolean') {
    errors.push({ field: 'isActive', message: 'isActive must be a boolean.' });
  }

  return errors.length > 0 ? errors : null;
}

function validateUrlField(fieldName, value, errors) {
  if (value === undefined || value === null || value === '') {
    return;
  }
  if (typeof value !== 'string' || value.trim().length > 2048) {
    errors.push({
      field: fieldName,
      message: `${fieldName} must be a valid HTTP/HTTPS URL string.`,
    });
    return;
  }
  try {
    parseAndValidateHttpUrl(value);
  } catch (err) {
    errors.push({
      field: fieldName,
      message: err.message || `${fieldName} is invalid.`,
    });
  }
}

function validateCreateEnvironmentBody(body) {
  const errors = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return [{ field: 'body', message: 'Request body must be a JSON object.' }];
  }

  for (const field of FORBIDDEN_ENV_HEALTH_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      errors.push({
        field,
        message: `${field} is managed by health checks and cannot be set manually.`,
      });
    }
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 64) {
    errors.push({
      field: 'name',
      message: 'name is required and must be between 1 and 64 characters.',
    });
  }

  if (!VALID_ENVIRONMENT_TYPES.has(body.type)) {
    errors.push({
      field: 'type',
      message: 'type must be one of DEVELOPMENT, STAGING, or PRODUCTION.',
    });
  }

  validateUrlField('url', body.url, errors);
  validateUrlField('healthCheckUrl', body.healthCheckUrl, errors);

  return errors.length > 0 ? errors : null;
}

function validateUpdateEnvironmentBody(body) {
  const errors = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return [{ field: 'body', message: 'Request body must be a JSON object.' }];
  }

  for (const field of FORBIDDEN_ENV_HEALTH_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      errors.push({
        field,
        message: `${field} is managed by health checks and cannot be modified manually.`,
      });
    }
  }

  const allowedKeys = ['name', 'type', 'url', 'healthCheckUrl', 'isActive'];
  const hasAny = allowedKeys.some((k) =>
    Object.prototype.hasOwnProperty.call(body, k)
  );
  if (!hasAny) {
    errors.push({
      field: 'body',
      message: 'At least one updatable field (name, type, url, healthCheckUrl, isActive) is required.',
    });
  }

  if (Object.prototype.hasOwnProperty.call(body, 'name')) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 64) {
      errors.push({
        field: 'name',
        message: 'name must be between 1 and 64 characters.',
      });
    }
  }

  if (Object.prototype.hasOwnProperty.call(body, 'type')) {
    if (!VALID_ENVIRONMENT_TYPES.has(body.type)) {
      errors.push({
        field: 'type',
        message: 'type must be one of DEVELOPMENT, STAGING, or PRODUCTION.',
      });
    }
  }

  if (Object.prototype.hasOwnProperty.call(body, 'url')) {
    validateUrlField('url', body.url, errors);
  }

  if (Object.prototype.hasOwnProperty.call(body, 'healthCheckUrl')) {
    validateUrlField('healthCheckUrl', body.healthCheckUrl, errors);
  }

  if (
    Object.prototype.hasOwnProperty.call(body, 'isActive') &&
    typeof body.isActive !== 'boolean'
  ) {
    errors.push({ field: 'isActive', message: 'isActive must be a boolean.' });
  }

  return errors.length > 0 ? errors : null;
}

module.exports = {
  VALID_ENVIRONMENT_TYPES,
  validateApplicationIdParams,
  validateEnvironmentIdParams,
  validateCreateApplicationBody,
  validateUpdateApplicationBody,
  validateCreateEnvironmentBody,
  validateUpdateEnvironmentBody,
};
