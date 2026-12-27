const { prisma } = require('../../config/prisma');
const { publishNotificationRead } = require('../../config/realtime');
const AppError = require('../../utils/appError');

const NOTIFICATION_SELECT = {
  id: true,
  userId: true,
  projectId: true,
  incidentId: true,
  type: true,
  title: true,
  message: true,
  readAt: true,
  createdAt: true,
};

/**
 * Create in-app Notification rows for active project members inside an existing transaction.
 * Excludes excludeUserId so users are not notified about their own manual actions.
 * For automated events, pass excludeUserId = null to notify all project members.
 */
async function createIncidentNotificationsInTx(
  tx,
  { projectId, incidentId, type, title, message, excludeUserId = null }
) {
  const members = await tx.projectMember.findMany({
    where: {
      projectId,
      ...(excludeUserId ? { userId: { not: excludeUserId } } : {}),
    },
    select: { userId: true },
  });

  if (members.length === 0) {
    return [];
  }

  const created = [];
  for (const member of members) {
    const row = await tx.notification.create({
      data: {
        userId: member.userId,
        projectId,
        incidentId,
        type,
        title,
        message,
      },
      select: NOTIFICATION_SELECT,
    });
    created.push(row);
  }

  return created;
}

async function listNotificationsForUser(
  userId,
  { page = 1, limit = 20, unreadOnly = false } = {}
) {
  const safePage = Number.isInteger(page) && page >= 1 ? page : 1;
  const safeLimit =
    Number.isInteger(limit) && limit >= 1 && limit <= 100 ? limit : 20;

  const where = { userId };
  if (unreadOnly) {
    where.readAt = null;
  }

  const [total, notifications] = await prisma.$transaction([
    prisma.notification.count({ where }),
    prisma.notification.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
      select: NOTIFICATION_SELECT,
    }),
  ]);

  return {
    notifications,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit) || 0,
    },
  };
}

async function getUnreadCountForUser(userId) {
  const unreadCount = await prisma.notification.count({
    where: { userId, readAt: null },
  });
  return { unreadCount };
}

async function markNotificationRead(userId, notificationId, realtimeOptions = {}) {
  const existing = await prisma.notification.findFirst({
    where: { id: notificationId, userId },
    select: NOTIFICATION_SELECT,
  });

  if (!existing) {
    throw new AppError('Notification not found.', 404);
  }

  if (existing.readAt !== null) {
    return existing;
  }

  const updated = await prisma.notification.update({
    where: { id: existing.id },
    data: { readAt: new Date() },
    select: NOTIFICATION_SELECT,
  });

  await publishNotificationRead({
    userId,
    payload: {
      notificationId: updated.id,
      readAt: updated.readAt.toISOString(),
    },
    io: realtimeOptions.io,
    emitter: realtimeOptions.emitter,
  });

  return updated;
}

async function markAllNotificationsRead(userId, realtimeOptions = {}) {
  const now = new Date();
  const result = await prisma.notification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: now },
  });

  if (result.count > 0) {
    await publishNotificationRead({
      userId,
      payload: {
        all: true,
        readAt: now.toISOString(),
      },
      io: realtimeOptions.io,
      emitter: realtimeOptions.emitter,
    });
  }

  return { updatedCount: result.count };
}

module.exports = {
  NOTIFICATION_SELECT,
  createIncidentNotificationsInTx,
  listNotificationsForUser,
  getUnreadCountForUser,
  markNotificationRead,
  markAllNotificationsRead,
};
