const { isValidUuid } = require('../../utils/validators');

const VALID_INCIDENT_SEVERITIES = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
const VALID_INCIDENT_STATUSES = new Set(['OPEN', 'ACKNOWLEDGED', 'RESOLVED']);
const MAX_PAGE_LIMIT = 100;

const FORBIDDEN_CREATE_FIELDS = [
  'projectId',
  'status',
  'source',
  'dedupeKey',
  'createdById',
  'acknowledgedById',
  'acknowledgedAt',
  'resolvedById',
  'resolvedAt',
  'resolutionSummary',
];

const FORBIDDEN_UPDATE_FIELDS = [
  ...FORBIDDEN_CREATE_FIELDS,
  'applicationId',
  'environmentId',
  'deploymentId',
  'executionId',
];

function validateIncidentIdParams(params) {
  const errors = [];
  if (!isValidUuid(params?.projectId)) {
    errors.push('Invalid projectId UUID.');
  }
  if (!isValidUuid(params?.incidentId)) {
    errors.push('Invalid incidentId UUID.');
  }
  return errors.length > 0 ? errors : null;
}

function validateCreateIncidentBody(body) {
  const errors = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return ['Request body must be a JSON object.'];
  }

  for (const field of FORBIDDEN_CREATE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      errors.push(`${field} cannot be set by the client.`);
    }
  }

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (title.length < 3 || title.length > 160) {
    errors.push('title is required and must be between 3 and 160 characters.');
  }

  let description = null;
  if (body.description !== undefined && body.description !== null) {
    if (typeof body.description !== 'string' || body.description.trim().length > 2000) {
      errors.push('description must be a string up to 2000 characters or null.');
    } else {
      description = body.description.trim() || null;
    }
  }

  let severity = 'MEDIUM';
  if (body.severity !== undefined && body.severity !== null && body.severity !== '') {
    const normalized = String(body.severity).trim().toUpperCase();
    if (!VALID_INCIDENT_SEVERITIES.has(normalized)) {
      errors.push('severity must be one of LOW, MEDIUM, HIGH, or CRITICAL.');
    } else {
      severity = normalized;
    }
  }

  const normalizeOptionalUuid = (fieldName) => {
    const raw = body[fieldName];
    if (raw === undefined || raw === null || raw === '') {
      return null;
    }
    const str = String(raw).trim();
    if (!isValidUuid(str)) {
      errors.push(`${fieldName} must be a valid UUID.`);
      return null;
    }
    return str;
  };

  const applicationId = normalizeOptionalUuid('applicationId');
  const environmentId = normalizeOptionalUuid('environmentId');
  const deploymentId = normalizeOptionalUuid('deploymentId');
  const executionId = normalizeOptionalUuid('executionId');

  if (environmentId !== null && applicationId === null) {
    errors.push('applicationId is required when environmentId is provided.');
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    errors: null,
    value: {
      title,
      description,
      severity,
      applicationId,
      environmentId,
      deploymentId,
      executionId,
    },
  };
}

function validateUpdateIncidentBody(body) {
  const errors = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return ['Request body must be a JSON object.'];
  }

  for (const field of FORBIDDEN_UPDATE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      errors.push(`${field} cannot be modified through this endpoint.`);
    }
  }

  const value = {};
  const hasTitle = Object.prototype.hasOwnProperty.call(body, 'title');
  const hasDescription = Object.prototype.hasOwnProperty.call(body, 'description');
  const hasSeverity = Object.prototype.hasOwnProperty.call(body, 'severity');

  if (!hasTitle && !hasDescription && !hasSeverity) {
    errors.push('At least one updatable field (title, description, severity) is required.');
  }

  if (hasTitle) {
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (title.length < 3 || title.length > 160) {
      errors.push('title must be between 3 and 160 characters.');
    } else {
      value.title = title;
    }
  }

  if (hasDescription) {
    if (body.description === null) {
      value.description = null;
    } else if (
      typeof body.description !== 'string' ||
      body.description.trim().length > 2000
    ) {
      errors.push('description must be a string up to 2000 characters or null.');
    } else {
      value.description = body.description.trim() || null;
    }
  }

  if (hasSeverity) {
    const normalized =
      typeof body.severity === 'string' ? body.severity.trim().toUpperCase() : '';
    if (!VALID_INCIDENT_SEVERITIES.has(normalized)) {
      errors.push('severity must be one of LOW, MEDIUM, HIGH, or CRITICAL.');
    } else {
      value.severity = normalized;
    }
  }

  if (errors.length > 0) {
    return { errors };
  }

  return { errors: null, value };
}

function validateListIncidentsQuery(query) {
  const errors = [];
  if (!query || typeof query !== 'object') {
    return null;
  }

  if (query.status !== undefined && query.status !== '') {
    const normalized = String(query.status).trim().toUpperCase();
    if (!VALID_INCIDENT_STATUSES.has(normalized)) {
      errors.push('status must be one of OPEN, ACKNOWLEDGED, or RESOLVED.');
    }
  }

  if (query.severity !== undefined && query.severity !== '') {
    const normalized = String(query.severity).trim().toUpperCase();
    if (!VALID_INCIDENT_SEVERITIES.has(normalized)) {
      errors.push('severity must be one of LOW, MEDIUM, HIGH, or CRITICAL.');
    }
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

function validateResolveIncidentBody(body) {
  if (body === undefined || body === null) {
    return { errors: null, value: { resolutionSummary: null } };
  }
  if (typeof body !== 'object' || Array.isArray(body)) {
    return ['Request body must be a JSON object.'];
  }

  const errors = [];
  for (const field of ['projectId', 'status', 'resolvedById', 'resolvedAt']) {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      errors.push(`${field} cannot be set by the client.`);
    }
  }

  let resolutionSummary = null;
  if (body.resolutionSummary !== undefined && body.resolutionSummary !== null) {
    if (
      typeof body.resolutionSummary !== 'string' ||
      body.resolutionSummary.trim().length > 1000
    ) {
      errors.push('resolutionSummary must be a string up to 1000 characters or null.');
    } else {
      resolutionSummary = body.resolutionSummary.trim() || null;
    }
  }

  if (errors.length > 0) {
    return { errors };
  }

  return { errors: null, value: { resolutionSummary } };
}

module.exports = {
  VALID_INCIDENT_SEVERITIES,
  VALID_INCIDENT_STATUSES,
  MAX_PAGE_LIMIT,
  validateIncidentIdParams,
  validateCreateIncidentBody,
  validateUpdateIncidentBody,
  validateListIncidentsQuery,
  validateResolveIncidentBody,
};
