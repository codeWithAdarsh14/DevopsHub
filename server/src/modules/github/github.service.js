const crypto = require('crypto');
const env = require('../../config/env');
const { prisma } = require('../../config/prisma');
const {
  generateAppJwt,
  getInstallationAccessToken,
  invalidateInstallationToken,
} = require('../../config/github');
const { hashToken } = require('../../utils/jwt');
const AppError = require('../../utils/appError');

const GITHUB_API_BASE_URL = 'https://api.github.com';
const GITHUB_API_VERSION = '2022-11-28';
const INSTALL_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const VALID_REPOSITORY_SELECTIONS = new Set(['all', 'selected']);
const TX_OPTIONS = { maxWait: 10000, timeout: 15000 };

const SAFE_INSTALLATION_SELECT = {
  id: true,
  installationId: true,
  accountId: true,
  accountLogin: true,
  accountType: true,
  repositorySelection: true,
  suspendedAt: true,
  removedAt: true,
  createdAt: true,
  updatedAt: true,
};

function generateInstallState() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashesEqualConstantTime(hexA, hexB) {
  if (typeof hexA !== 'string' || typeof hexB !== 'string') {
    return false;
  }
  const bufA = Buffer.from(hexA, 'hex');
  const bufB = Buffer.from(hexB, 'hex');
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

async function createInstallationUrl(userId) {
  try {
    env.validateGitHubConfig();
  } catch (error) {
    throw new AppError(error.message, 503);
  }

  const rawState = generateInstallState();
  const stateHash = hashToken(rawState);
  const expiresAt = new Date(Date.now() + INSTALL_STATE_TTL_MS);

  await prisma.gitHubInstallState.create({
    data: {
      userId,
      stateHash,
      expiresAt,
    },
  });

  const url = `https://github.com/apps/${encodeURIComponent(
    env.githubAppSlug
  )}/installations/new?state=${encodeURIComponent(rawState)}`;

  return {
    url,
    expiresAt: expiresAt.toISOString(),
  };
}

async function consumeInstallState(rawState) {
  if (!rawState || typeof rawState !== 'string') {
    throw new AppError('Invalid or missing installation state.', 400);
  }

  const incomingHash = hashToken(rawState);

  return prisma.$transaction(async (tx) => {
    const record = await tx.gitHubInstallState.findUnique({
      where: { stateHash: incomingHash },
      select: {
        id: true,
        userId: true,
        stateHash: true,
        expiresAt: true,
        consumedAt: true,
      },
    });

    if (!record || !hashesEqualConstantTime(record.stateHash, incomingHash)) {
      throw new AppError('Invalid installation state.', 400);
    }

    if (record.consumedAt !== null) {
      throw new AppError('Installation state has already been used.', 400);
    }

    if (record.expiresAt <= new Date()) {
      throw new AppError('Installation state has expired.', 400);
    }

    // Atomic conditional consume prevents concurrent callback replay.
    const updated = await tx.gitHubInstallState.updateMany({
      where: {
        id: record.id,
        consumedAt: null,
      },
      data: {
        consumedAt: new Date(),
      },
    });

    if (updated.count !== 1) {
      throw new AppError('Installation state has already been used.', 400);
    }

    return record.userId;
  }, TX_OPTIONS);
}

async function fetchGitHubInstallationMetadata(
  installationId,
  fetchImpl = globalThis.fetch
) {
  const appJwt = generateAppJwt();
  const url = `${GITHUB_API_BASE_URL}/app/installations/${installationId}`;

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${appJwt}`,
        'X-GitHub-Api-Version': GITHUB_API_VERSION,
        'User-Agent': 'DevOpsHub-App',
      },
    });
  } catch {
    throw new AppError('Failed to reach GitHub API.', 502);
  }

  if (!response.ok) {
    if (response.status === 404) {
      throw new AppError('GitHub App installation not found.', 404);
    }
    if (response.status === 401 || response.status === 403) {
      throw new AppError('GitHub App authentication failed.', 502);
    }
    if (response.status === 429) {
      throw new AppError('GitHub API rate limit exceeded.', 429);
    }
    throw new AppError(
      `GitHub API request failed with status ${response.status}.`,
      502
    );
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new AppError('Invalid response received from GitHub API.', 502);
  }

  const accountLogin =
    typeof data?.account?.login === 'string' ? data.account.login.trim() : '';
  const accountType =
    typeof data?.account?.type === 'string' ? data.account.type.trim() : '';

  if (!accountLogin || !accountType) {
    throw new AppError(
      'GitHub API returned incomplete installation metadata.',
      502
    );
  }

  let accountId = null;
  if (data?.account?.id !== undefined && data?.account?.id !== null) {
    try {
      const parsed = BigInt(String(data.account.id));
      if (parsed > 0n) {
        accountId = parsed;
      }
    } catch {
      accountId = null;
    }
  }

  const repositorySelection = VALID_REPOSITORY_SELECTIONS.has(
    data?.repository_selection
  )
    ? data.repository_selection
    : null;

  let suspendedAt = null;
  if (data?.suspended_at) {
    const parsedMs = Date.parse(data.suspended_at);
    if (Number.isFinite(parsedMs)) {
      suspendedAt = new Date(parsedMs);
    }
  }

  return {
    accountId,
    accountLogin,
    accountType,
    repositorySelection,
    suspendedAt,
  };
}

async function handleInstallationCallback(
  { installationId, state },
  { fetchImpl = globalThis.fetch } = {}
) {
  const userId = await consumeInstallState(state);
  const metadata = await fetchGitHubInstallationMetadata(
    installationId,
    fetchImpl
  );
  const externalId = BigInt(installationId);

  const saved = await prisma.$transaction(async (tx) => {
    const existing = await tx.gitHubInstallation.findUnique({
      where: { installationId: externalId },
      select: {
        id: true,
        userId: true,
      },
    });

    if (existing && existing.userId !== userId) {
      throw new AppError(
        'This GitHub installation is already connected to another account.',
        409
      );
    }

    if (existing) {
      return tx.gitHubInstallation.update({
        where: { id: existing.id },
        data: {
          accountId: metadata.accountId,
          accountLogin: metadata.accountLogin,
          accountType: metadata.accountType,
          repositorySelection: metadata.repositorySelection,
          suspendedAt: metadata.suspendedAt,
          removedAt: null,
        },
        select: SAFE_INSTALLATION_SELECT,
      });
    }

    try {
      return await tx.gitHubInstallation.create({
        data: {
          userId,
          installationId: externalId,
          accountId: metadata.accountId,
          accountLogin: metadata.accountLogin,
          accountType: metadata.accountType,
          repositorySelection: metadata.repositorySelection,
          suspendedAt: metadata.suspendedAt,
        },
        select: SAFE_INSTALLATION_SELECT,
      });
    } catch (error) {
      if (error?.code === 'P2002') {
        throw new AppError(
          'This GitHub installation is already connected to another account.',
          409
        );
      }
      throw error;
    }
  }, TX_OPTIONS);

  if (metadata.suspendedAt !== null) {
    invalidateInstallationToken(installationId);
  }

  return saved;
}

async function listInstallationsForUser(userId) {
  return prisma.gitHubInstallation.findMany({
    where: {
      userId,
      removedAt: null,
    },
    select: SAFE_INSTALLATION_SELECT,
    orderBy: { createdAt: 'desc' },
  });
}

async function fetchAllGitHubAppInstallations({ fetchImpl = globalThis.fetch } = {}) {
  const appJwt = generateAppJwt();
  const perPage = 100;
  let page = 1;
  const results = [];

  while (page <= 10) {
    const url = `${GITHUB_API_BASE_URL}/app/installations?per_page=${perPage}&page=${page}`;
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${appJwt}`,
          'X-GitHub-Api-Version': GITHUB_API_VERSION,
          'User-Agent': 'DevOpsHub-App',
        },
      });
    } catch {
      throw new AppError('Failed to reach GitHub API.', 502);
    }

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new AppError('GitHub App authentication failed.', 502);
      }
      if (response.status === 429) {
        throw new AppError('GitHub API rate limit exceeded.', 429);
      }
      throw new AppError(
        `GitHub API request failed with status ${response.status}.`,
        502
      );
    }

    let data;
    try {
      data = await response.json();
    } catch {
      throw new AppError('Invalid response received from GitHub API.', 502);
    }

    if (!Array.isArray(data)) {
      throw new AppError(
        'GitHub API returned an invalid installations payload.',
        502
      );
    }

    results.push(...data);
    if (data.length < perPage) {
      break;
    }
    page += 1;
  }

  return results;
}

function parseInstallationMetadata(data) {
  let externalId = null;
  if (data?.id !== undefined && data?.id !== null) {
    try {
      const parsed = BigInt(String(data.id));
      if (parsed > 0n) {
        externalId = parsed;
      }
    } catch {
      externalId = null;
    }
  }

  const accountLogin =
    typeof data?.account?.login === 'string' ? data.account.login.trim() : '';
  const accountType =
    typeof data?.account?.type === 'string' ? data.account.type.trim() : '';

  if (!externalId || !accountLogin || !accountType) {
    return null;
  }

  let accountId = null;
  if (data?.account?.id !== undefined && data?.account?.id !== null) {
    try {
      const parsed = BigInt(String(data.account.id));
      if (parsed > 0n) {
        accountId = parsed;
      }
    } catch {
      accountId = null;
    }
  }

  const repositorySelection = VALID_REPOSITORY_SELECTIONS.has(
    data?.repository_selection
  )
    ? data.repository_selection
    : null;

  let suspendedAt = null;
  if (data?.suspended_at) {
    const parsedMs = Date.parse(data.suspended_at);
    if (Number.isFinite(parsedMs)) {
      suspendedAt = new Date(parsedMs);
    }
  }

  return {
    externalId,
    accountId,
    accountLogin,
    accountType,
    repositorySelection,
    suspendedAt,
  };
}

async function syncInstallationsForUser(userId, { fetchImpl = globalThis.fetch } = {}) {
  try {
    env.validateGitHubConfig();
  } catch (error) {
    throw new AppError(error.message, 503);
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, githubUserId: true },
  });

  if (!user) {
    throw new AppError('User not found.', 404);
  }

  const rawInstallations = await fetchAllGitHubAppInstallations({ fetchImpl });
  let syncedCount = 0;
  let skippedCount = 0;

  for (const raw of rawInstallations) {
    const metadata = parseInstallationMetadata(raw);
    if (!metadata) {
      skippedCount += 1;
      continue;
    }

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.gitHubInstallation.findUnique({
        where: { installationId: metadata.externalId },
        select: { id: true, userId: true, removedAt: true },
      });

      if (existing && existing.userId !== userId) {
        return { status: 'skipped' };
      }

      if (existing) {
        // Do not silently reactivate locally disconnected installations during sync.
        if (existing.removedAt !== null) {
          return { status: 'skipped' };
        }
        await tx.gitHubInstallation.update({
          where: { id: existing.id },
          data: {
            accountId: metadata.accountId,
            accountLogin: metadata.accountLogin,
            accountType: metadata.accountType,
            repositorySelection: metadata.repositorySelection,
            suspendedAt: metadata.suspendedAt,
          },
        });
        return { status: 'updated', suspended: metadata.suspendedAt !== null };
      }

      // Claim unclaimed installations ONLY when the user's verified GitHub
      // identity matches the installation account ID. Platform roles (including
      // SUPER_ADMIN) cannot claim arbitrary unclaimed installations via sync.
      const matchesGitHubUser =
        user.githubUserId !== null &&
        metadata.accountId !== null &&
        user.githubUserId === metadata.accountId;

      if (!matchesGitHubUser) {
        return { status: 'skipped' };
      }

      try {
        await tx.gitHubInstallation.create({
          data: {
            userId,
            installationId: metadata.externalId,
            accountId: metadata.accountId,
            accountLogin: metadata.accountLogin,
            accountType: metadata.accountType,
            repositorySelection: metadata.repositorySelection,
            suspendedAt: metadata.suspendedAt,
          },
        });
        return { status: 'created', suspended: metadata.suspendedAt !== null };
      } catch (error) {
        if (error?.code === 'P2002') {
          return { status: 'skipped' };
        }
        throw error;
      }
    });

    if (result.status === 'created' || result.status === 'updated') {
      syncedCount += 1;
      if (result.suspended) {
        invalidateInstallationToken(String(metadata.externalId));
      }
    } else {
      skippedCount += 1;
    }
  }

  const installations = await listInstallationsForUser(userId);
  return {
    installations,
    syncedCount,
    skippedCount,
  };
}

async function disconnectInstallation(userId, installationId) {
  const externalId = BigInt(installationId);

  const updated = await prisma.$transaction(async (tx) => {
    const existing = await tx.gitHubInstallation.findUnique({
      where: { installationId: externalId },
      select: {
        id: true,
        userId: true,
        removedAt: true,
      },
    });

    if (!existing || existing.userId !== userId || existing.removedAt !== null) {
      throw new AppError('GitHub installation not found.', 404);
    }

    // Atomic conditional update prevents concurrent duplicate disconnects.
    const result = await tx.gitHubInstallation.updateMany({
      where: {
        id: existing.id,
        userId,
        removedAt: null,
      },
      data: {
        removedAt: new Date(),
      },
    });

    if (result.count !== 1) {
      throw new AppError('GitHub installation not found.', 404);
    }

    return tx.gitHubInstallation.findUnique({
      where: { id: existing.id },
      select: SAFE_INSTALLATION_SELECT,
    });
  });

  invalidateInstallationToken(installationId);

  return updated;
}

function formatSafeRepository(repo) {
  return {
    id: String(repo.id),
    name: repo.name,
    full_name: repo.full_name,
    private: Boolean(repo.private),
    html_url: repo.html_url,
    default_branch: repo.default_branch || 'main',
    owner: {
      login: repo.owner?.login || '',
    },
  };
}

async function getActiveOwnedInstallation(userId, installationId) {
  const externalId = BigInt(installationId);

  const installation = await prisma.gitHubInstallation.findUnique({
    where: { installationId: externalId },
    select: {
      id: true,
      userId: true,
      installationId: true,
      suspendedAt: true,
      removedAt: true,
    },
  });

  if (
    !installation ||
    installation.userId !== userId ||
    installation.removedAt !== null
  ) {
    throw new AppError('GitHub installation not found.', 404);
  }

  if (installation.suspendedAt !== null) {
    throw new AppError('GitHub installation is suspended.', 409);
  }

  return installation;
}

async function fetchInstallationRepositoriesPage(
  installationId,
  { page = 1, perPage = 30, fetchImpl = globalThis.fetch } = {}
) {
  const token = await getInstallationAccessToken(installationId, { fetchImpl });
  const url = `${GITHUB_API_BASE_URL}/installation/repositories?per_page=${perPage}&page=${page}`;

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': GITHUB_API_VERSION,
        'User-Agent': 'DevOpsHub-App',
      },
    });
  } catch {
    throw new AppError('Failed to reach GitHub API.', 502);
  }

  if (!response.ok) {
    if (response.status === 404) {
      throw new AppError('GitHub installation repositories not found.', 404);
    }
    if (response.status === 401 || response.status === 403) {
      throw new AppError('GitHub API authorization failed.', 502);
    }
    if (response.status === 429) {
      throw new AppError('GitHub API rate limit exceeded.', 429);
    }
    throw new AppError(
      `GitHub API request failed with status ${response.status}.`,
      502
    );
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new AppError('Invalid response received from GitHub API.', 502);
  }

  if (!Array.isArray(data?.repositories)) {
    throw new AppError(
      'GitHub API returned an invalid repositories payload.',
      502
    );
  }

  const totalCount =
    typeof data.total_count === 'number'
      ? data.total_count
      : data.repositories.length;

  return {
    repositories: data.repositories.map(formatSafeRepository),
    pagination: {
      page,
      perPage,
      totalCount,
      hasNextPage: page * perPage < totalCount,
    },
  };
}

async function listInstallationRepositories(
  userId,
  installationId,
  { page = 1, perPage = 30, fetchImpl = globalThis.fetch } = {}
) {
  await getActiveOwnedInstallation(userId, installationId);
  return fetchInstallationRepositoriesPage(installationId, {
    page,
    perPage,
    fetchImpl,
  });
}

async function findVerifiedRepositoryInInstallation(
  userId,
  installationId,
  repositoryId,
  { fetchImpl = globalThis.fetch } = {}
) {
  const installation = await getActiveOwnedInstallation(userId, installationId);
  const targetRepoId = String(repositoryId);
  const perPage = 100;
  let page = 1;

  while (page <= 10) {
    const result = await fetchInstallationRepositoriesPage(installationId, {
      page,
      perPage,
      fetchImpl,
    });

    const match = result.repositories.find((repo) => repo.id === targetRepoId);
    if (match) {
      return {
        installation,
        repository: match,
      };
    }

    if (!result.pagination.hasNextPage) {
      break;
    }
    page += 1;
  }

  throw new AppError('Repository not found in this GitHub installation.', 404);
}

async function fetchRepositoryWorkflowsPage(
  installationId,
  repoFullName,
  { page = 1, perPage = 100, fetchImpl = globalThis.fetch } = {}
) {
  const parts = String(repoFullName || '').split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new AppError('Invalid linked repository full name.', 400);
  }
  const encodedRepo = `${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`;
  const token = await getInstallationAccessToken(installationId, { fetchImpl });
  const url = `${GITHUB_API_BASE_URL}/repos/${encodedRepo}/actions/workflows?per_page=${perPage}&page=${page}`;

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': GITHUB_API_VERSION,
        'User-Agent': 'DevOpsHub-App',
      },
    });
  } catch {
    throw new AppError('Failed to reach GitHub API.', 502);
  }

  if (!response.ok) {
    if (response.status === 404) {
      throw new AppError('GitHub repository workflows not found.', 404);
    }
    if (response.status === 401 || response.status === 403) {
      throw new AppError('GitHub API authorization failed.', 502);
    }
    if (response.status === 429) {
      throw new AppError('GitHub API rate limit exceeded.', 429);
    }
    throw new AppError(
      `GitHub API request failed with status ${response.status}.`,
      502
    );
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new AppError('Invalid response received from GitHub API.', 502);
  }

  if (!Array.isArray(data?.workflows)) {
    throw new AppError('GitHub API returned an invalid workflows payload.', 502);
  }

  const totalCount =
    typeof data.total_count === 'number'
      ? data.total_count
      : data.workflows.length;

  return {
    workflows: data.workflows,
    hasNextPage: page * perPage < totalCount,
  };
}

async function findVerifiedWorkflowInRepository(
  installationId,
  repoFullName,
  { githubWorkflowId = null, workflowPath = null, fetchImpl = globalThis.fetch } = {}
) {
  const targetId = githubWorkflowId !== null ? String(githubWorkflowId) : null;
  const targetPath = workflowPath !== null ? String(workflowPath).trim() : null;
  let page = 1;

  while (page <= 10) {
    const result = await fetchRepositoryWorkflowsPage(
      installationId,
      repoFullName,
      { page, perPage: 100, fetchImpl }
    );

    const match = result.workflows.find((wf) => {
      if (targetId !== null && targetPath !== null) {
        return String(wf.id) === targetId && wf.path === targetPath;
      }
      if (targetId !== null) {
        return String(wf.id) === targetId;
      }
      return wf.path === targetPath;
    });

    if (match) {
      const parsedId = BigInt(String(match.id));
      if (parsedId <= 0n) {
        throw new AppError('GitHub returned an invalid workflow ID.', 502);
      }
      return {
        id: parsedId,
        name: typeof match.name === 'string' ? match.name : '',
        path: typeof match.path === 'string' ? match.path : null,
      };
    }

    if (!result.hasNextPage) {
      break;
    }
    page += 1;
  }

  throw new AppError('GitHub workflow not found in repository.', 404);
}

module.exports = {
  INSTALL_STATE_TTL_MS,
  SAFE_INSTALLATION_SELECT,
  createInstallationUrl,
  consumeInstallState,
  fetchGitHubInstallationMetadata,
  handleInstallationCallback,
  listInstallationsForUser,
  fetchAllGitHubAppInstallations,
  syncInstallationsForUser,
  disconnectInstallation,
  getActiveOwnedInstallation,
  listInstallationRepositories,
  findVerifiedRepositoryInInstallation,
  findVerifiedWorkflowInRepository,
};
