const express = require('express');
const authMiddleware = require('../../middleware/authMiddleware');
const requirePlatformRole = require('../../middleware/requirePlatformRole');
const validateRequest = require('../../middleware/validateRequest');
const { isValidUuid } = require('../../utils/validators');
const adminService = require('./admin.service');
const adminController = require('./admin.controller');

const router = express.Router();

// Strictly restricted to platform SUPER_ADMIN. Project ADMIN has zero access here.
router.use(authMiddleware, requirePlatformRole('SUPER_ADMIN'));

function validateUserIdParam(params) {
  if (!isValidUuid(params?.userId)) {
    return ['Invalid userId UUID.'];
  }
  return null;
}

function validatePlatformRoleBody(body) {
  if (!body || typeof body !== 'object') {
    return ['Request body is required.'];
  }
  if (!adminService.VALID_PLATFORM_ROLES.includes(body.role)) {
    return [
      `role must be one of: ${adminService.VALID_PLATFORM_ROLES.join(', ')}.`,
    ];
  }
  return { errors: null, value: { role: body.role } };
}

router.get('/users', adminController.listUsers);
router.get('/projects', adminController.listProjects);
router.get('/audit-logs', adminController.listAuditLogs);

router.patch(
  '/users/:userId/role',
  validateRequest({
    params: validateUserIdParam,
    body: validatePlatformRoleBody,
  }),
  adminController.updateUserPlatformRole
);

module.exports = router;
