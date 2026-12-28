const express = require('express');
const authMiddleware = require('../../middleware/authMiddleware');
const validateRequest = require('../../middleware/validateRequest');
const {
  validateCallbackQuery,
  validateInstallationIdParam,
  validateRepoListQuery,
} = require('./github.validation');
const githubController = require('./github.controller');

const router = express.Router();

router.get('/install/url', authMiddleware, githubController.getInstallUrl);

router.get(
  '/install/callback',
  validateRequest({ query: validateCallbackQuery }),
  githubController.handleInstallCallback
);

router.get(
  '/installations',
  authMiddleware,
  githubController.listInstallations
);

router.post(
  '/installations/sync',
  authMiddleware,
  githubController.syncInstallations
);

router.get(
  '/installations/:installationId/repositories',
  authMiddleware,
  validateRequest({
    params: validateInstallationIdParam,
    query: validateRepoListQuery,
  }),
  githubController.listInstallationRepositories
);

router.delete(
  '/installations/:installationId',
  authMiddleware,
  validateRequest({ params: validateInstallationIdParam }),
  githubController.disconnectInstallation
);

module.exports = router;
