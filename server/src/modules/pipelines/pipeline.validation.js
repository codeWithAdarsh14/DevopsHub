const { isValidUuid } = require('../../utils/validators');
const { parsePositiveIntString } = require('../github/github.validation');

function validatePipelineIdParams(params) {
  const errors = [];
  if (!isValidUuid(params?.projectId)) {
    errors.push('Invalid projectId UUID.');
  }
  if (!isValidUuid(params?.pipelineId)) {
    errors.push('Invalid pipelineId UUID.');
  }
  return errors.length > 0 ? errors : null;
}

function validateCreatePipelineBody(body) {
  const errors = [];

  if (!body || typeof body !== 'object') {
    return ['Request body is required.'];
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) {
    errors.push('Pipeline name is required.');
  } else if (name.length > 120) {
    errors.push('Pipeline name must not exceed 120 characters.');
  }

  let githubWorkflowId = null;
  if (
    body.githubWorkflowId !== undefined &&
    body.githubWorkflowId !== null &&
    body.githubWorkflowId !== ''
  ) {
    const parsedId = parsePositiveIntString(body.githubWorkflowId);
    if (!parsedId) {
      errors.push('githubWorkflowId must be a positive integer.');
    } else {
      githubWorkflowId = parsedId;
    }
  }

  let workflowPath = null;
  if (
    body.workflowPath !== undefined &&
    body.workflowPath !== null &&
    body.workflowPath !== ''
  ) {
    const trimmedPath =
      typeof body.workflowPath === 'string' ? body.workflowPath.trim() : '';
    if (!trimmedPath || trimmedPath.length > 255) {
      errors.push('workflowPath must be a valid non-empty path.');
    } else {
      workflowPath = trimmedPath;
    }
  }

  if (githubWorkflowId === null && workflowPath === null) {
    errors.push('Either githubWorkflowId or workflowPath is required.');
  }

  let branch = null;
  if (body.branch !== undefined && body.branch !== null && body.branch !== '') {
    const trimmedBranch =
      typeof body.branch === 'string' ? body.branch.trim() : '';
    if (!trimmedBranch || trimmedBranch.length > 120) {
      errors.push('branch must be between 1 and 120 characters.');
    } else {
      branch = trimmedBranch;
    }
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    errors: null,
    value: {
      name,
      githubWorkflowId,
      workflowPath,
      branch,
    },
  };
}

function validateUpdatePipelineBody(body) {
  const errors = [];

  if (!body || typeof body !== 'object') {
    return ['Request body is required.'];
  }

  if (body.githubWorkflowId !== undefined) {
    errors.push('githubWorkflowId cannot be updated after pipeline creation.');
  }

  if (body.workflowPath !== undefined) {
    errors.push('workflowPath cannot be updated after pipeline creation.');
  }

  const value = {};

  if (body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 120) {
      errors.push('name must be between 1 and 120 characters.');
    } else {
      value.name = name;
    }
  }

  if (body.branch !== undefined) {
    if (body.branch === null || body.branch === '') {
      value.branch = null;
    } else {
      const branch =
        typeof body.branch === 'string' ? body.branch.trim() : '';
      if (!branch || branch.length > 120) {
        errors.push('branch must be between 1 and 120 characters.');
      } else {
        value.branch = branch;
      }
    }
  }

  if (body.isActive !== undefined) {
    if (typeof body.isActive !== 'boolean') {
      errors.push('isActive must be a boolean.');
    } else {
      value.isActive = body.isActive;
    }
  }

  if (Object.keys(value).length === 0 && errors.length === 0) {
    errors.push(
      'At least one updatable field (name, branch, isActive) is required.'
    );
  }

  if (errors.length > 0) {
    return { errors };
  }

  return { errors: null, value };
}

const VALID_EXECUTION_STATUSES = [
  'QUEUED',
  'IN_PROGRESS',
  'SUCCESS',
  'FAILURE',
  'CANCELLED',
];

function validateExecutionIdParams(params) {
  const errors = [];
  if (!isValidUuid(params?.projectId)) {
    errors.push('Invalid projectId UUID.');
  }
  if (!isValidUuid(params?.pipelineId)) {
    errors.push('Invalid pipelineId UUID.');
  }
  if (!isValidUuid(params?.executionId)) {
    errors.push('Invalid executionId UUID.');
  }
  return errors.length > 0 ? errors : null;
}

function validateListExecutionsQuery(query) {
  const errors = [];
  let page = 1;
  let limit = 20;
  let status = undefined;

  if (query?.page !== undefined) {
    const parsedPage = Number(query.page);
    if (!Number.isInteger(parsedPage) || parsedPage < 1) {
      errors.push('page must be a positive integer.');
    } else {
      page = parsedPage;
    }
  }

  if (query?.limit !== undefined) {
    const parsedLimit = Number(query.limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
      errors.push('limit must be an integer between 1 and 100.');
    } else {
      limit = parsedLimit;
    }
  }

  if (query?.status !== undefined && query.status !== '') {
    const rawStatus =
      typeof query.status === 'string' ? query.status.trim().toUpperCase() : '';
    if (!VALID_EXECUTION_STATUSES.includes(rawStatus)) {
      errors.push(
        `status must be one of: ${VALID_EXECUTION_STATUSES.join(', ')}.`
      );
    } else {
      status = rawStatus;
    }
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    errors: null,
    value: {
      page,
      limit,
      ...(status !== undefined ? { status } : {}),
    },
  };
}

module.exports = {
  VALID_EXECUTION_STATUSES,
  validatePipelineIdParams,
  validateExecutionIdParams,
  validateListExecutionsQuery,
  validateCreatePipelineBody,
  validateUpdatePipelineBody,
};

