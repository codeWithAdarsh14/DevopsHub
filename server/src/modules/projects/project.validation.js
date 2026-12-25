const { isValidUuid } = require('../../utils/validators');
const { ROLE_RANK } = require('./project.permissions');
const { parsePositiveIntString } = require('../github/github.validation');

const VALID_PROJECT_ROLES = Object.keys(ROLE_RANK);

function validateProjectIdParam(params) {
  if (!isValidUuid(params?.projectId)) {
    return ['Invalid projectId UUID.'];
  }
  return null;
}

function validateMemberParams(params) {
  const errors = [];
  if (!isValidUuid(params?.projectId)) {
    errors.push('Invalid projectId UUID.');
  }
  if (!isValidUuid(params?.memberId)) {
    errors.push('Invalid memberId UUID.');
  }
  return errors.length > 0 ? errors : null;
}

function validateCreateProjectBody(body) {
  const errors = [];

  if (!body || typeof body !== 'object') {
    return ['Request body is required.'];
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) {
    errors.push('Project name is required.');
  } else if (name.length > 120) {
    errors.push('Project name must not exceed 120 characters.');
  }

  const repoFullName =
    typeof body.repoFullName === 'string' ? body.repoFullName.trim() : '';
  if (!repoFullName || !repoFullName.includes('/')) {
    errors.push('repoFullName must be in "owner/repo" format.');
  }

  let githubRepoId;
  if (body.githubRepoId === undefined || body.githubRepoId === null || body.githubRepoId === '') {
    errors.push('githubRepoId is required.');
  } else {
    try {
      githubRepoId = BigInt(String(body.githubRepoId).trim());
      if (githubRepoId <= 0n) {
        errors.push('githubRepoId must be a positive integer.');
      }
    } catch {
      errors.push('githubRepoId must be a valid integer.');
    }
  }

  const defaultBranch =
    body.defaultBranch === undefined
      ? 'main'
      : typeof body.defaultBranch === 'string'
        ? body.defaultBranch.trim()
        : '';
  if (!defaultBranch) {
    errors.push('defaultBranch must be a non-empty string.');
  }

  let installationId = null;
  if (body.installationId !== undefined && body.installationId !== null && body.installationId !== '') {
    if (!isValidUuid(body.installationId)) {
      errors.push('installationId must be a valid UUID.');
    } else {
      installationId = body.installationId.trim();
    }
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    errors: null,
    value: {
      name,
      githubRepoId,
      repoFullName,
      defaultBranch,
      installationId,
    },
  };
}

function validateUpdateProjectBody(body) {
  const errors = [];

  if (!body || typeof body !== 'object') {
    return ['Request body is required.'];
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

  if (body.defaultBranch !== undefined) {
    const defaultBranch =
      typeof body.defaultBranch === 'string' ? body.defaultBranch.trim() : '';
    if (!defaultBranch || defaultBranch.length > 120) {
      errors.push('defaultBranch must be between 1 and 120 characters.');
    } else {
      value.defaultBranch = defaultBranch;
    }
  }

  if (Object.keys(value).length === 0 && errors.length === 0) {
    errors.push('At least one updatable field (name, defaultBranch) is required.');
  }

  if (errors.length > 0) {
    return { errors };
  }

  return { errors: null, value };
}

function validateAddMemberBody(body) {
  const errors = [];

  if (!body || typeof body !== 'object') {
    return ['Request body is required.'];
  }

  if (!isValidUuid(body.userId)) {
    errors.push('userId must be a valid UUID.');
  }

  if (!VALID_PROJECT_ROLES.includes(body.role)) {
    errors.push(`role must be one of: ${VALID_PROJECT_ROLES.join(', ')}.`);
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    errors: null,
    value: {
      userId: body.userId.trim(),
      role: body.role,
    },
  };
}

function validateUpdateMemberRoleBody(body) {
  if (!body || typeof body !== 'object') {
    return ['Request body is required.'];
  }

  if (!VALID_PROJECT_ROLES.includes(body.role)) {
    return [`role must be one of: ${VALID_PROJECT_ROLES.join(', ')}.`];
  }

  return {
    errors: null,
    value: { role: body.role },
  };
}

function validateTransferOwnershipBody(body) {
  if (!body || typeof body !== 'object') {
    return ['Request body is required.'];
  }

  if (!isValidUuid(body.newOwnerUserId)) {
    return ['newOwnerUserId must be a valid UUID.'];
  }

  return {
    errors: null,
    value: { newOwnerUserId: body.newOwnerUserId.trim() },
  };
}

function validateLinkRepositoryBody(body) {
  const errors = [];

  if (!body || typeof body !== 'object') {
    return ['Request body is required.'];
  }

  const installationId = parsePositiveIntString(body.installationId);
  if (!installationId) {
    errors.push('installationId must be a positive integer.');
  }

  const repositoryId = parsePositiveIntString(body.repositoryId);
  if (!repositoryId) {
    errors.push('repositoryId must be a positive integer.');
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    errors: null,
    value: { installationId, repositoryId },
  };
}

module.exports = {
  validateProjectIdParam,
  validateMemberParams,
  validateCreateProjectBody,
  validateUpdateProjectBody,
  validateAddMemberBody,
  validateUpdateMemberRoleBody,
  validateTransferOwnershipBody,
  validateLinkRepositoryBody,
};
