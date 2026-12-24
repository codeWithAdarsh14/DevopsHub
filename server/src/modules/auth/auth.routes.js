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

module.exports = router;
