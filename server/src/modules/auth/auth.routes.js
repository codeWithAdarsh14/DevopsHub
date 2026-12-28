const express = require('express');
const validateRequest = require('../../middleware/validateRequest');
const authMiddleware = require('../../middleware/authMiddleware');
const csrfOriginCheck = require('../../middleware/csrfOriginCheck');
const {
  registerLimiter,
  loginLimiter,
  refreshLimiter,
} = require('../../middleware/rateLimiter');
const {
  validateRegisterBody,
  validateLoginBody,
  validateUpdateProfileBody,
  validateChangePasswordBody,
} = require('./auth.validation');
const authController = require('./auth.controller');

const router = express.Router();

router.post(
  '/register',
  registerLimiter,
  validateRequest({ body: validateRegisterBody }),
  authController.register
);

router.post(
  '/login',
  loginLimiter,
  validateRequest({ body: validateLoginBody }),
  authController.login
);

router.post(
  '/refresh',
  refreshLimiter,
  csrfOriginCheck,
  authController.refresh
);

router.post('/logout', csrfOriginCheck, authController.logout);

router.get('/me', authMiddleware, authController.me);

router.patch(
  '/me',
  authMiddleware,
  validateRequest({ body: validateUpdateProfileBody }),
  authController.updateMe
);

router.post(
  '/change-password',
  authMiddleware,
  validateRequest({ body: validateChangePasswordBody }),
  authController.changePassword
);

router.get('/sessions', authMiddleware, authController.listSessions);

router.post(
  '/sessions/revoke-others',
  authMiddleware,
  csrfOriginCheck,
  authController.revokeOtherSessions
);

module.exports = router;
