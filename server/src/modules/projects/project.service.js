const { prisma } = require('../../config/prisma');
const { publishProjectAccessRevoked } = require('../../config/realtime');
const AppError = require('../../utils/appError');
const {
  PROJECT_ROLES,
  canAssignRole,
  canModifyMember,
} = require('./project.permissions');
const {
  findVerifiedRepositoryInInstallation,
} = require('../github/github.service');

const PROJECT_MEMBER_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  githubUsername: true,
  avatarUrl: true,
};

const MEMBER_SELECT = {
  id: true,
  projectId: true,
  userId: true,
  role: true,
  createdAt: true,
  updatedAt: true,
  user: {
    select: PROJECT_MEMBER_USER_SELECT,
  },
};

// Locks the project row inside a transaction to serialize last-owner & ownership mutations.
async function lockProjectRow(tx, projectId) {
  const rows = await tx.$queryRaw`
    SELECT "id", "userId" FROM "Project" WHERE "id" = ${projectId}::uuid FOR UPDATE
  `;
  if (!rows || rows.length === 0) {
    throw new AppError('Project not found.', 404);
  }
  return rows[0];
}

async function listProjectsForUser(userId) {
  const memberships = await prisma.projectMember.findMany({
    where: { userId },
    select: {
      role: true,
      project: {
        select: {
          id: true,
          userId: true,
          installationId: true,
          name: true,
          githubRepoId: true,
          repoFullName: true,
          defaultBranch: true,
          createdAt: true,
          updatedAt: true,
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  return memberships.map((m) => ({
    ...m.project,
    myRole: m.role,
  }));
}

async function createProject(ownerUserId, data) {
  return prisma.$transaction(async (tx) => {
    if (data.installationId) {
      const installation = await tx.gitHubInstallation.findUnique({
        where: { id: data.installationId },
        select: { id: true, userId: true, removedAt: true, suspendedAt: true },
      });
      if (
        !installation ||
        installation.userId !== ownerUserId ||
        installation.removedAt !== null
      ) {
        throw new AppError('GitHub installation not found.', 404);
      }
      if (installation.suspendedAt !== null) {
        throw new AppError('GitHub installation is suspended.', 409);
      }
    }

    const project = await tx.project.create({
      data: {
        userId: ownerUserId,
        installationId: data.installationId,
        name: data.name,
        githubRepoId: data.githubRepoId,
        repoFullName: data.repoFullName,
        defaultBranch: data.defaultBranch,
      },
    });

    await tx.projectMember.create({
      data: {
        projectId: project.id,
        userId: ownerUserId,
        role: PROJECT_ROLES.OWNER,
      },
    });

    return {
      ...project,
      myRole: PROJECT_ROLES.OWNER,
    };
  });
}

async function getProjectById(projectId, myRole) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      userId: true,
      installationId: true,
      name: true,
      githubRepoId: true,
      repoFullName: true,
      defaultBranch: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!project) {
    throw new AppError('Project not found.', 404);
  }

  return {
    ...project,
    myRole,
  };
}

async function updateProject(projectId, data) {
  return prisma.project.update({
    where: { id: projectId },
    data,
    select: {
      id: true,
      userId: true,
      installationId: true,
      name: true,
      githubRepoId: true,
      repoFullName: true,
      defaultBranch: true,
      createdAt: true,
      updatedAt: true,
    },
  });
}

async function deleteProject(projectId) {
  await prisma.project.delete({
    where: { id: projectId },
  });
}

async function listMembers(projectId) {
  return prisma.projectMember.findMany({
    where: { projectId },
    select: MEMBER_SELECT,
    orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
  });
}

async function addMember(projectId, actorRole, { userId, role }) {
  if (!canAssignRole(actorRole, role)) {
    throw new AppError('Insufficient permissions to assign this role.', 403);
  }

  const targetUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true },
  });
  if (!targetUser) {
    throw new AppError('User not found.', 404);
  }

  return prisma.projectMember.create({
    data: {
      projectId,
      userId,
      role,
    },
    select: MEMBER_SELECT,
  });
}

async function updateMemberRole(projectId, memberId, actorRole, nextRole) {
  return prisma.$transaction(async (tx) => {
    const lockedProject = await lockProjectRow(tx, projectId);

    const target = await tx.projectMember.findFirst({
      where: {
        id: memberId,
        projectId,
      },
      select: {
        id: true,
        userId: true,
        role: true,
      },
    });

    if (!target) {
      throw new AppError('Project member not found.', 404);
    }

    if (!canModifyMember(actorRole, target.role, nextRole)) {
      throw new AppError('Insufficient permissions to modify this member role.', 403);
    }

    if (target.userId === lockedProject.userId && nextRole !== PROJECT_ROLES.OWNER) {
      throw new AppError(
        'Cannot demote the canonical project owner. Transfer ownership first.',
        409
      );
    }

    if (target.role === PROJECT_ROLES.OWNER && nextRole !== PROJECT_ROLES.OWNER) {
      const ownerCount = await tx.projectMember.count({
        where: {
          projectId,
          role: PROJECT_ROLES.OWNER,
        },
      });
      if (ownerCount <= 1) {
        throw new AppError('Cannot demote the last owner of a project.', 409);
      }
    }

    return tx.projectMember.update({
      where: { id: target.id },
      data: { role: nextRole },
      select: MEMBER_SELECT,
    });
  });
}

async function removeMember(projectId, memberId, actorRole, realtimeOptions = {}) {
  const removed = await prisma.$transaction(async (tx) => {
    const lockedProject = await lockProjectRow(tx, projectId);

    const target = await tx.projectMember.findFirst({
      where: {
        id: memberId,
        projectId,
      },
      select: {
        id: true,
        userId: true,
        role: true,
      },
    });

    if (!target) {
      throw new AppError('Project member not found.', 404);
    }

    if (!canModifyMember(actorRole, target.role)) {
      throw new AppError('Insufficient permissions to remove this member.', 403);
    }

    if (target.userId === lockedProject.userId) {
      throw new AppError(
        'Cannot remove the canonical project owner. Transfer ownership first.',
        409
      );
    }

    if (target.role === PROJECT_ROLES.OWNER) {
      const ownerCount = await tx.projectMember.count({
        where: {
          projectId,
          role: PROJECT_ROLES.OWNER,
        },
      });
      if (ownerCount <= 1) {
        throw new AppError('Cannot remove the last owner of a project.', 409);
      }
    }

    await tx.projectMember.delete({
      where: { id: target.id },
    });

    return { memberId: target.id, userId: target.userId };
  }, { maxWait: 10000, timeout: 15000 });

  // Evict only the removed user's sockets AFTER the transaction commits.
  const publishFn =
    typeof realtimeOptions.publishRevokedFn === 'function'
      ? realtimeOptions.publishRevokedFn
      : publishProjectAccessRevoked;
  await publishFn({
    projectId,
    targetUserId: removed.userId,
    io: realtimeOptions.io,
    emitter: realtimeOptions.emitter,
  });
}

async function transferOwnership(projectId, currentOwnerUserId, newOwnerUserId) {
  if (currentOwnerUserId === newOwnerUserId) {
    throw new AppError('Target user is already the project owner.', 400);
  }

  return prisma.$transaction(async (tx) => {
    const lockedProject = await lockProjectRow(tx, projectId);

    if (lockedProject.userId !== currentOwnerUserId) {
      throw new AppError(
        'Only the canonical project owner can transfer ownership.',
        403
      );
    }

    const currentOwnerMember = await tx.projectMember.findUnique({
      where: {
        projectId_userId: {
          projectId,
          userId: currentOwnerUserId,
        },
      },
      select: { id: true, role: true },
    });

    if (!currentOwnerMember || currentOwnerMember.role !== PROJECT_ROLES.OWNER) {
      throw new AppError(
        'Only the canonical project owner can transfer ownership.',
        403
      );
    }

    const newOwnerUser = await tx.user.findUnique({
      where: { id: newOwnerUserId },
      select: { id: true },
    });
    if (!newOwnerUser) {
      throw new AppError('Target user not found.', 404);
    }

    await tx.projectMember.upsert({
      where: {
        projectId_userId: {
          projectId,
          userId: newOwnerUserId,
        },
      },
      create: {
        projectId,
        userId: newOwnerUserId,
        role: PROJECT_ROLES.OWNER,
      },
      update: {
        role: PROJECT_ROLES.OWNER,
      },
    });

    await tx.projectMember.update({
      where: { id: currentOwnerMember.id },
      data: { role: PROJECT_ROLES.ADMIN },
    });

    return tx.project.update({
      where: { id: projectId },
      data: { userId: newOwnerUserId },
      select: {
        id: true,
        userId: true,
        name: true,
        githubRepoId: true,
        repoFullName: true,
        defaultBranch: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }, { maxWait: 10000, timeout: 15000 });
}

async function linkProjectRepository(
  projectId,
  actorUserId,
  { installationId, repositoryId },
  { fetchImpl = globalThis.fetch } = {}
) {
  const { installation, repository } =
    await findVerifiedRepositoryInInstallation(
      actorUserId,
      installationId,
      repositoryId,
      { fetchImpl }
    );

  try {
    return await prisma.$transaction(async (tx) => {
      await lockProjectRow(tx, projectId);

      return tx.project.update({
        where: { id: projectId },
        data: {
          installationId: installation.id,
          githubRepoId: BigInt(repository.id),
          repoFullName: repository.full_name,
          defaultBranch: repository.default_branch,
          isPrivate: repository.private,
          htmlUrl: repository.html_url,
          syncedAt: new Date(),
        },
        select: {
          id: true,
          userId: true,
          installationId: true,
          name: true,
          githubRepoId: true,
          repoFullName: true,
          defaultBranch: true,
          isPrivate: true,
          htmlUrl: true,
          syncedAt: true,
          createdAt: true,
          updatedAt: true,
        },
      });
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      throw new AppError(
        'This GitHub repository is already linked to another project.',
        409
      );
    }
    throw error;
  }
}

async function unlinkProjectRepository(projectId) {
  return prisma.$transaction(async (tx) => {
    await lockProjectRow(tx, projectId);

    return tx.project.update({
      where: { id: projectId },
      data: {
        installationId: null,
        githubRepoId: null,
        repoFullName: null,
        isPrivate: null,
        htmlUrl: null,
        syncedAt: null,
      },
      select: {
        id: true,
        userId: true,
        installationId: true,
        name: true,
        githubRepoId: true,
        repoFullName: true,
        defaultBranch: true,
        isPrivate: true,
        htmlUrl: true,
        syncedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  });
}

module.exports = {
  listProjectsForUser,
  createProject,
  getProjectById,
  updateProject,
  deleteProject,
  listMembers,
  addMember,
  updateMemberRole,
  removeMember,
  transferOwnership,
  linkProjectRepository,
  unlinkProjectRepository,
};
