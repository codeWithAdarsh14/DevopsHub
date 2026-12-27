const express = require('express');
const authMiddleware = require('../../middleware/authMiddleware');
const validateRequest = require('../../middleware/validateRequest');
const {
  validateNotificationIdParam,
  validateListNotificationsQuery,
} = require('./notification.validation');
const notificationController = require('./notification.controller');

const router = express.Router();

router.use(authMiddleware);

router.get(
  '/',
  validateRequest({ query: validateListNotificationsQuery }),
  notificationController.listNotifications
);

router.get('/unread-count', notificationController.getUnreadCount);

router.patch(
  '/:notificationId/read',
  validateRequest({ params: validateNotificationIdParam }),
  notificationController.markRead
);

router.post('/read-all', notificationController.markAllRead);

module.exports = router;
