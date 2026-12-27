const notificationService = require('./notification.service');
const { sendSuccess } = require('../../utils/apiResponse');

async function listNotifications(req, res, next) {
  try {
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 20;
    const unreadOnly =
      String(req.query.unreadOnly || '').trim().toLowerCase() === 'true';

    const result = await notificationService.listNotificationsForUser(
      req.user.id,
      { page, limit, unreadOnly }
    );
    return sendSuccess(res, {
      message: 'Notifications retrieved',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

async function getUnreadCount(req, res, next) {
  try {
    const result = await notificationService.getUnreadCountForUser(req.user.id);
    return sendSuccess(res, {
      message: 'Unread notification count retrieved',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

async function markRead(req, res, next) {
  try {
    const notification = await notificationService.markNotificationRead(
      req.user.id,
      req.params.notificationId
    );
    return sendSuccess(res, {
      message: 'Notification marked as read',
      data: { notification },
    });
  } catch (error) {
    return next(error);
  }
}

async function markAllRead(req, res, next) {
  try {
    const result = await notificationService.markAllNotificationsRead(
      req.user.id
    );
    return sendSuccess(res, {
      message: 'Notifications marked as read',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  listNotifications,
  getUnreadCount,
  markRead,
  markAllRead,
};
