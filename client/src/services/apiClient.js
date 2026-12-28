const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api';

// In-memory only: access tokens are never written to localStorage or sessionStorage.
let accessToken = null;
let sessionGeneration = 0;
let inFlightRefresh = null;
let onSessionExpiredCallback = null;

export class ApiError extends Error {
  constructor(message, { status = 0, errors = null, code = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors;
    this.code = code;
  }
}

export function setAccessToken(token) {
  accessToken = typeof token === 'string' && token.length > 0 ? token : null;
}

export function getAccessToken() {
  return accessToken;
}

export function clearSessionState() {
  sessionGeneration += 1;
  accessToken = null;
}

export function getSessionGeneration() {
  return sessionGeneration;
}

export function setOnSessionExpired(callback) {
  onSessionExpiredCallback = typeof callback === 'function' ? callback : null;
}

function getFriendlyStatusMessage(status, serverMessage) {
  if (serverMessage) return serverMessage;
  if (status === 401) return 'Authentication required. Please sign in again.';
  if (status === 403) return 'You do not have permission to perform this action.';
  if (status === 404) return 'The requested resource was not found.';
  if (status === 429) return 'Too many requests. Please wait a moment and try again.';
  if (status === 503) return 'Service temporarily unavailable. Please retry shortly.';
  return `Request failed with status ${status}.`;
}

async function parseJsonSafely(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * Single-flight refresh that deduplicates concurrent 401 refresh calls and
 * guards against stale responses restoring a session after logout.
 */
export async function refreshAccessToken() {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  const startedGeneration = sessionGeneration;

  inFlightRefresh = (async () => {
    let response;
    try {
      response = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
    } catch {
      throw new ApiError('Unable to reach the DevOpsHub API.', { status: 0 });
    }

    const payload = await parseJsonSafely(response);

    if (startedGeneration !== sessionGeneration) {
      throw new ApiError('Session changed during refresh.', {
        status: 401,
        code: 'STALE_REFRESH',
      });
    }

    if (!response.ok || !payload?.data?.accessToken) {
      setAccessToken(null);
      throw new ApiError(
        getFriendlyStatusMessage(response.status, payload?.message),
        { status: response.status, errors: payload?.errors ?? null }
      );
    }

    setAccessToken(payload.data.accessToken);
    return payload.data;
  })().finally(() => {
    inFlightRefresh = null;
  });

  return inFlightRefresh;
}

export async function apiRequest(
  path,
  {
    method = 'GET',
    body,
    headers = {},
    credentials = 'same-origin',
    auth = true,
    skipRefresh = false,
    _retried = false,
  } = {}
) {
  const requestHeaders = { ...headers };
  if (body !== undefined && !requestHeaders['Content-Type']) {
    requestHeaders['Content-Type'] = 'application/json';
  }
  if (auth && accessToken) {
    requestHeaders.Authorization = `Bearer ${accessToken}`;
  }

  const startedGeneration = sessionGeneration;
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      credentials,
      headers: requestHeaders,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError('Unable to reach the DevOpsHub API.', { status: 0 });
  }

  if (
    response.status === 401 &&
    auth &&
    !skipRefresh &&
    !_retried &&
    startedGeneration === sessionGeneration
  ) {
    try {
      await refreshAccessToken();
    } catch (refreshError) {
      if (refreshError?.code !== 'STALE_REFRESH' && onSessionExpiredCallback) {
        onSessionExpiredCallback();
      }
      throw refreshError;
    }

    return apiRequest(path, {
      method,
      body,
      headers,
      credentials,
      auth,
      skipRefresh: true,
      _retried: true,
    });
  }

  const payload = await parseJsonSafely(response);

  if (!response.ok) {
    throw new ApiError(
      getFriendlyStatusMessage(response.status, payload?.message),
      { status: response.status, errors: payload?.errors ?? null }
    );
  }

  return payload;
}

export async function fetchHealth() {
  return apiRequest('/health', { auth: false, skipRefresh: true });
}

export const authApi = {
  register: (body) =>
    apiRequest('/auth/register', {
      method: 'POST',
      body,
      credentials: 'include',
      auth: false,
      skipRefresh: true,
    }),
  login: (body) =>
    apiRequest('/auth/login', {
      method: 'POST',
      body,
      credentials: 'include',
      auth: false,
      skipRefresh: true,
    }),
  refresh: () => refreshAccessToken(),
  logout: () =>
    apiRequest('/auth/logout', {
      method: 'POST',
      credentials: 'include',
      auth: false,
      skipRefresh: true,
    }),
  me: () => apiRequest('/auth/me', { auth: true }),
  updateProfile: (body) =>
    apiRequest('/auth/me', { method: 'PATCH', body }),
  changePassword: (body) =>
    apiRequest('/auth/change-password', {
      method: 'POST',
      body,
      credentials: 'include',
    }),
  listSessions: () =>
    apiRequest('/auth/sessions', { credentials: 'include' }),
  revokeOtherSessions: () =>
    apiRequest('/auth/sessions/revoke-others', {
      method: 'POST',
      credentials: 'include',
    }),
};

export const projectsApi = {
  list: () => apiRequest('/projects'),
  get: (projectId) => apiRequest(`/projects/${projectId}`),
  create: (body) =>
    apiRequest('/projects', {
      method: 'POST',
      body,
    }),
  update: (projectId, body) =>
    apiRequest(`/projects/${projectId}`, {
      method: 'PATCH',
      body,
    }),
  remove: (projectId) =>
    apiRequest(`/projects/${projectId}`, {
      method: 'DELETE',
    }),
  listMembers: (projectId) => apiRequest(`/projects/${projectId}/members`),
  addMember: (projectId, body) =>
    apiRequest(`/projects/${projectId}/members`, {
      method: 'POST',
      body,
    }),
  updateMemberRole: (projectId, memberId, role) =>
    apiRequest(`/projects/${projectId}/members/${memberId}`, {
      method: 'PATCH',
      body: { role },
    }),
  removeMember: (projectId, memberId) =>
    apiRequest(`/projects/${projectId}/members/${memberId}`, {
      method: 'DELETE',
    }),
  transferOwnership: (projectId, newOwnerUserId) =>
    apiRequest(`/projects/${projectId}/transfer-ownership`, {
      method: 'POST',
      body: { newOwnerUserId },
    }),
  unlinkRepository: (projectId) =>
    apiRequest(`/projects/${projectId}/repository`, {
      method: 'DELETE',
    }),
};

export const observabilityApi = {
  summary: (projectId) => apiRequest(`/projects/${projectId}/observability/summary`),
};

function toQueryString(params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '' && v !== 'ALL') {
      qs.set(k, String(v));
    }
  }
  const str = qs.toString();
  return str ? `?${str}` : '';
}

export const pipelinesApi = {
  list: (projectId) => apiRequest(`/projects/${projectId}/pipelines`),
  get: (projectId, pipelineId) =>
    apiRequest(`/projects/${projectId}/pipelines/${pipelineId}`),
  create: (projectId, body) =>
    apiRequest(`/projects/${projectId}/pipelines`, { method: 'POST', body }),
  update: (projectId, pipelineId, body) =>
    apiRequest(`/projects/${projectId}/pipelines/${pipelineId}`, {
      method: 'PATCH',
      body,
    }),
  deactivate: (projectId, pipelineId) =>
    apiRequest(`/projects/${projectId}/pipelines/${pipelineId}`, {
      method: 'DELETE',
    }),
  listExecutions: (projectId, pipelineId, query = {}) =>
    apiRequest(
      `/projects/${projectId}/pipelines/${pipelineId}/executions${toQueryString(query)}`
    ),
  getExecution: (projectId, pipelineId, executionId) =>
    apiRequest(
      `/projects/${projectId}/pipelines/${pipelineId}/executions/${executionId}`
    ),
};

export const applicationsApi = {
  list: (projectId) => apiRequest(`/projects/${projectId}/applications`),
  get: (projectId, applicationId) =>
    apiRequest(`/projects/${projectId}/applications/${applicationId}`),
  create: (projectId, body) =>
    apiRequest(`/projects/${projectId}/applications`, { method: 'POST', body }),
  update: (projectId, applicationId, body) =>
    apiRequest(`/projects/${projectId}/applications/${applicationId}`, {
      method: 'PATCH',
      body,
    }),
  listEnvironments: (projectId, applicationId) =>
    apiRequest(
      `/projects/${projectId}/applications/${applicationId}/environments`
    ),
  createEnvironment: (projectId, applicationId, body) =>
    apiRequest(
      `/projects/${projectId}/applications/${applicationId}/environments`,
      { method: 'POST', body }
    ),
  updateEnvironment: (projectId, applicationId, environmentId, body) =>
    apiRequest(
      `/projects/${projectId}/applications/${applicationId}/environments/${environmentId}`,
      { method: 'PATCH', body }
    ),
  runHealthCheck: (projectId, applicationId, environmentId) =>
    apiRequest(
      `/projects/${projectId}/applications/${applicationId}/environments/${environmentId}/health-check`,
      { method: 'POST' }
    ),
};

export const deploymentsApi = {
  list: (projectId, query = {}) =>
    apiRequest(`/projects/${projectId}/deployments${toQueryString(query)}`),
  get: (projectId, deploymentId) =>
    apiRequest(`/projects/${projectId}/deployments/${deploymentId}`),
  create: (projectId, body) =>
    apiRequest(`/projects/${projectId}/deployments`, { method: 'POST', body }),
  updateStatus: (projectId, deploymentId, status) =>
    apiRequest(`/projects/${projectId}/deployments/${deploymentId}/status`, {
      method: 'PATCH',
      body: { status },
    }),
  rollback: (projectId, deploymentId, reason) =>
    apiRequest(`/projects/${projectId}/deployments/${deploymentId}/rollback`, {
      method: 'POST',
      body: { reason },
    }),
};

export const incidentsApi = {
  list: (projectId, query = {}) =>
    apiRequest(`/projects/${projectId}/incidents${toQueryString(query)}`),
  get: (projectId, incidentId) =>
    apiRequest(`/projects/${projectId}/incidents/${incidentId}`),
  create: (projectId, body) =>
    apiRequest(`/projects/${projectId}/incidents`, { method: 'POST', body }),
  update: (projectId, incidentId, body) =>
    apiRequest(`/projects/${projectId}/incidents/${incidentId}`, {
      method: 'PATCH',
      body,
    }),
  acknowledge: (projectId, incidentId) =>
    apiRequest(`/projects/${projectId}/incidents/${incidentId}/acknowledge`, {
      method: 'POST',
    }),
  resolve: (projectId, incidentId, resolutionSummary) =>
    apiRequest(`/projects/${projectId}/incidents/${incidentId}/resolve`, {
      method: 'POST',
      body: resolutionSummary ? { resolutionSummary } : {},
    }),
};

export const notificationsApi = {
  list: (query = {}) => apiRequest(`/notifications${toQueryString(query)}`),
  unreadCount: () => apiRequest('/notifications/unread-count'),
  markRead: (notificationId) =>
    apiRequest(`/notifications/${notificationId}/read`, { method: 'PATCH' }),
  markAllRead: () =>
    apiRequest('/notifications/read-all', { method: 'POST' }),
};

export const githubApi = {
  getInstallUrl: () => apiRequest('/github/install/url'),
  completeCallback: (query = {}) =>
    apiRequest(`/github/install/callback${toQueryString(query)}`, {
      auth: false,
      skipRefresh: true,
    }),
  listInstallations: () => apiRequest('/github/installations'),
  syncInstallations: () =>
    apiRequest('/github/installations/sync', { method: 'POST' }),
  listRepositories: (installationId, query = {}) =>
    apiRequest(
      `/github/installations/${installationId}/repositories${toQueryString(query)}`
    ),
  disconnectInstallation: (installationId) =>
    apiRequest(`/github/installations/${installationId}`, { method: 'DELETE' }),
  linkProjectRepository: (projectId, body) =>
    apiRequest(`/projects/${projectId}/repository`, { method: 'PUT', body }),
  unlinkProjectRepository: (projectId) =>
    apiRequest(`/projects/${projectId}/repository`, { method: 'DELETE' }),
};

export const SOCKET_BASE_URL = API_BASE_URL.replace(/\/api\/?$/, '');
