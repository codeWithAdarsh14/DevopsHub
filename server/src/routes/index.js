const express = require('express');
const healthRoutes = require('../modules/health/health.routes');
const authRoutes = require('../modules/auth/auth.routes');
const projectRoutes = require('../modules/projects/project.routes');
const adminRoutes = require('../modules/admin/admin.routes');
const githubRoutes = require('../modules/github/github.routes');
const notificationRoutes = require('../modules/notifications/notification.routes');

const router = express.Router();

router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/projects', projectRoutes);
router.use('/admin', adminRoutes);
router.use('/github', githubRoutes);
router.use('/notifications', notificationRoutes);

module.exports = router;
