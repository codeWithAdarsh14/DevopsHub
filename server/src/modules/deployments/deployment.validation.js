const { isValidUuid } = require('../../utils/validators');

const VALID_DEPLOYMENT_STATUSES = new Set([
  'PENDING',
  'IN_PROGRESS',
  'SUCCESS',
  'FAILURE',
  'ROLLED_BACK',
]);
const ALLOWED_STATUS_UPDATES = new Set(['IN_PROGRESS', 'SUCCESS', 'FAILURE']);
const MAX_PAGE_LIMIT = 100;

const FORBIDDEN_CREATE_FIELDS = [
  'projectId',
  'triggeredById',
  'rollbackOfId',
  'rollbackReason',
  'status',
  'completedAt',
];

function validateDeploymentIdParams(params) {
  const errors = [];
  if (!isValidUuid(params?.projectId)) {
    errors.push('Invalid projectId UUID.');
  }
  if (!isValidUuid(params?.deploymentId)) {
    errors.push('Invalid deploymentId UUID.');
  }
  return errors.length > 0 ? errors : null;
}

function validateCreateDeploymentBody(body) {
  const errors = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return ['Request body must be a JSON object.'];
  }

  for (const field of FORBIDDEN_CREATE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      errors.push(`${field} cannot be set by the client.`);
    }
  }

  const applicationId =
    body.applicationId !== undefined && body.applicationId !== null && body.applicationId !== ''
      ? String(body.applicationId).trim()
      : null;
  if (applicationId !== null && !isValidUuid(applicationId)) {
    errors.push('applicationId must be a valid UUID.');
  }

  const environmentId =
    body.environmentId !== undefined && body.environmentId !== null && body.environmentId !== ''
      ? String(body.environmentId).trim()
      : null;
  if (environmentId !== null && !isValidUuid(environmentId)) {
    errors.push('environmentId must be a valid UUID.');
  }

  if (environmentId !== null && applicationId === null) {
    errors.push('applicationId is required when environmentId is provided.');
  }

  const executionId =
    body.executionId !== undefined && body.executionId !== null && body.executionId !== ''
      ? String(body.executionId).trim()
      : null;
  if (executionId !== null && !isValidUuid(executionId)) {
    errors.push('executionId must be a valid UUID.');
  }

  let environment = null;
  if (body.environment !== undefined && body.environment !== null && body.environment !== '') {
    const trimmed = typeof body.environment === 'string' ? body.environment.trim() : '';
    if (!trimmed || trimmed.length > 64) {
      errors.push('environment must be a string between 1 and 64 characters.');
    } else {
      environment = trimmed;
    }
  }

  if (environmentId === null && environment === null) {
    errors.push('Either environmentId or environment is required.');
  }

  let commitSha = null;
  if (body.commitSha !== undefined && body.commitSha !== null && body.commitSha !== '') {
    const trimmed = typeof body.commitSha === 'string' ? body.commitSha.trim() : '';
    if (!trimmed || trimmed.length > 64) {
      errors.push('commitSha must be a string between 1 and 64 characters.');
    } else {
      commitSha = trimmed;
    }
  }

  let version = null;
  if (body.version !== undefined && body.version !== null && body.version !== '') {
    const trimmed = typeof body.version === 'string' ? body.version.trim() : '';
    if (!trimmed || trimmed.length > 100) {
      errors.push('version must be a string between 1 and 100 characters.');
    } else {
      version = trimmed;
    }
  }

  let deployedAt = null;
  if (body.deployedAt !== undefined && body.deployedAt !== null && body.deployedAt !== '') {
    const ms = Date.parse(String(body.deployedAt));
    if (!Number.isFinite(ms)) {
      errors.push('deployedAt must be a valid ISO timestamp.');
    } else {
      deployedAt = new Date(ms);
    }
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    errors: null,
    value: {
      applicationId,
      environmentId,
      executionId,
      environment,
      commitSha,
      version,
      deployedAt,
    },
  };
}

function validateListDeploymentsQuery(query) {
  const errors = [];
  if (!query || typeof query !== 'object') {
    return null;
  }

  if (query.applicationId !== undefined && query.applicationId !== '') {
    if (!isValidUuid(String(query.applicationId).trim())) {
      errors.push('applicationId must be a valid UUID.');
    }
  }

  if (query.environmentId !== undefined && query.environmentId !== '') {
    if (!isValidUuid(String(query.environmentId).trim())) {
      errors.push('environmentId must be a valid UUID.');
    }
  }

  if (query.status !== undefined && query.status !== '') {
    const normalized = String(query.status).trim().toUpperCase();
    if (!VALID_DEPLOYMENT_STATUSES.has(normalized)) {
      errors.push(
        'status must be one of PENDING, IN_PROGRESS, SUCCESS, FAILURE, or ROLLED_BACK.'
      );
    }
  }

  if (query.page !== undefined && query.page !== '') {
    const page = Number(query.page);
    if (!Number.isInteger(page) || page < 1) {
      errors.push('page must be a positive integer.');
    }
  }

  if (query.limit !== undefined && query.limit !== '') {
    const limit = Number(query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_LIMIT) {
      errors.push(`limit must be an integer between 1 and ${MAX_PAGE_LIMIT}.`);
    }
  }

  return errors.length > 0 ? errors : null;
}

function validateUpdateDeploymentStatusBody(body) {
  const errors = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return ['Request body must be a JSON object.'];
  }

  for (const field of ['projectId', 'triggeredById', 'rollbackOfId', 'completedAt', 'deployedAt']) {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      errors.push(`${field} cannot be modified through this endpoint.`);
    }
  }

  const status = typeof body.status === 'string' ? body.status.trim().toUpperCase() : '';
  if (!ALLOWED_STATUS_UPDATES.has(status)) {
    errors.push('status must be one of IN_PROGRESS, SUCCESS, or FAILURE.');
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    errors: null,
    value: { status },
  };
}

function validateRollbackBody(body) {
  const errors = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return ['Request body must be a JSON object.'];
  }

  for (const field of ['projectId', 'triggeredById', 'rollbackOfId', 'status', 'completedAt']) {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      errors.push(`${field} cannot be set by the client.`);
    }
  }

  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 3 || reason.length > 500) {
    errors.push('reason is required and must be between 3 and 500 characters.');
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    errors: null,
    value: { reason },
  };
}

module.exports = {
  VALID_DEPLOYMENT_STATUSES,
  ALLOWED_STATUS_UPDATES,
  MAX_PAGE_LIMIT,
  validateDeploymentIdParams,
  validateCreateDeploymentBody,
  validateListDeploymentsQuery,
  validateUpdateDeploymentStatusBody,
  validateRollbackBody,
};
