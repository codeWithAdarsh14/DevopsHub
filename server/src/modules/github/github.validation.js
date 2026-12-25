const POSITIVE_INT_REGEX = /^\d+$/;
const VALID_SETUP_ACTIONS = new Set(['install', 'update', 'request']);

function parsePositiveIntString(rawValue) {
  const value = String(rawValue ?? '').trim();
  if (!POSITIVE_INT_REGEX.test(value)) {
    return null;
  }
  try {
    return BigInt(value) > 0n ? value : null;
  } catch {
    return null;
  }
}

function validateCallbackQuery(query) {
  const errors = [];

  if (!query || typeof query !== 'object') {
    return ['Query parameters are required.'];
  }

  const state = typeof query.state === 'string' ? query.state.trim() : '';
  if (!state) {
    errors.push('state query parameter is required.');
  }

  const installationId = parsePositiveIntString(query.installation_id);
  if (!installationId) {
    errors.push('installation_id must be a positive integer.');
  }

  const setupActionRaw =
    query.setup_action === undefined
      ? null
      : typeof query.setup_action === 'string'
        ? query.setup_action.trim()
        : '';

  if (setupActionRaw !== null && !VALID_SETUP_ACTIONS.has(setupActionRaw)) {
    errors.push(
      `setup_action must be one of: ${Array.from(VALID_SETUP_ACTIONS).join(', ')}.`
    );
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    errors: null,
    value: {
      state,
      installation_id: installationId,
      setup_action: setupActionRaw,
    },
  };
}

function validateInstallationIdParam(params) {
  const installationId = parsePositiveIntString(params?.installationId);
  if (!installationId) {
    return ['installationId must be a positive integer.'];
  }

  return {
    errors: null,
    value: { installationId },
  };
}

function validateRepoListQuery(query) {
  const errors = [];
  let page = 1;
  let perPage = 30;

  if (query?.page !== undefined) {
    const parsedPage = Number(query.page);
    if (!Number.isInteger(parsedPage) || parsedPage < 1) {
      errors.push('page must be a positive integer.');
    } else {
      page = parsedPage;
    }
  }

  if (query?.per_page !== undefined) {
    const parsedPerPage = Number(query.per_page);
    if (!Number.isInteger(parsedPerPage) || parsedPerPage < 1 || parsedPerPage > 100) {
      errors.push('per_page must be an integer between 1 and 100.');
    } else {
      perPage = parsedPerPage;
    }
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    errors: null,
    value: { page, per_page: perPage },
  };
}

module.exports = {
  VALID_SETUP_ACTIONS,
  parsePositiveIntString,
  validateCallbackQuery,
  validateInstallationIdParam,
  validateRepoListQuery,
};
