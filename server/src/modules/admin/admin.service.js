const { prisma } = require('../../config/prisma');
const AppError = require('../../utils/appError');
const { SAFE_USER_SELECT } = require('../../middleware/authMiddleware');
const { logAuditEvent } = require('./audit.service');

const VALID_PLATFORM_ROLES = ['SUPER_ADMIN', 'USER'];

async function listUsers(actorId) {
  const users = await prisma.user.findMany({
    select: SAFE_USER_SELECT,
    orderBy: { createdAt: 'desc' },
  });

  await logAuditEvent({
    actorId,
    action: 'ADMIN_LIST_USERS',
    targetType: 'User',
    metadata: { count: users.length },
  });

  return users;
}

async function listProjects(actorId) {
  const projects = await prisma.project.findMany({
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
      _count: {
        select: { members: true },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  await logAuditEvent({
    actorId,
    action: 'ADMIN_LIST_PROJECTS',
    targetType: 'Project',
    metadata: { count: projects.length },
  });

  return projects;
}

async function listAuditLogs() {
  return prisma.auditLog.findMany({
    select: {
      id: true,
      actorId: true,
      action: true,
      targetType: true,
      targetId: true,
      metadata: true,
      createdAt: true,
      actor: {
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
        },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
}

async function updateUserPlatformRole(actorId, targetUserId, nextRole) {
  if (!VALID_PLATFORM_ROLES.includes(nextRole)) {
    throw new AppError('Invalid platform role.', 400);
  }

  if (actorId === targetUserId && nextRole !== 'SUPER_ADMIN') {
    throw new AppError('You cannot demote yourself from SUPER_ADMIN.', 409);
  }

  return prisma.$transaction(async (tx) => {
    // Lock all SUPER_ADMIN rows in deterministic order so concurrent demotions
    // cannot remove the last SUPER_ADMIN or invert row locks.
    await tx.$queryRaw`
      SELECT "id" FROM "User" WHERE "role" = 'SUPER_ADMIN'::"PlatformRole" ORDER BY "id" FOR UPDATE
    `;

    const target = await tx.user.findUnique({
      where: { id: targetUserId },
      select: {
        id: true,
        role: true,
      },
    });

    if (!target) {
      throw new AppError('User not found.', 404);
    }

    if (target.role === 'SUPER_ADMIN' && nextRole !== 'SUPER_ADMIN') {
      const superAdminCount = await tx.user.count({
        where: { role: 'SUPER_ADMIN' },
      });
      if (superAdminCount <= 1) {
        throw new AppError('Cannot demote the last SUPER_ADMIN.', 409);
      }
    }

    const updated = await tx.user.update({
      where: { id: targetUserId },
      data: { role: nextRole },
      select: SAFE_USER_SELECT,
    });

    await logAuditEvent(
      {
        actorId,
        action: 'ADMIN_UPDATE_USER_PLATFORM_ROLE',
        targetType: 'User',
        targetId: targetUserId,
        metadata: {
          previousRole: target.role,
          newRole: nextRole,
        },
      },
      tx
    );

    return updated;
  }, { maxWait: 10000, timeout: 15000 });
}

module.exports = {
  VALID_PLATFORM_ROLES,
  listUsers,
  listProjects,
  listAuditLogs,
  updateUserPlatformRole,
};
