const express = require('express');
const authMiddleware = require('../../middleware/authMiddleware');
const requireProjectRole = require('../../middleware/requireProjectRole');
const validateRequest = require('../../middleware/validateRequest');
const { PROJECT_ROLES } = require('../projects/project.permissions');
const { validateProjectIdParam } = require('../projects/project.validation');
const {
  validateApplicationIdParams,
  validateEnvironmentIdParams,
  validateCreateApplicationBody,
  validateUpdateApplicationBody,
  validateCreateEnvironmentBody,
  validateUpdateEnvironmentBody,
} = require('./application.validation');
const applicationController = require('./application.controller');

const router = express.Router({ mergeParams: true });

router.use(authMiddleware);

router.post(
  '/',
  validateRequest({
    params: validateProjectIdParam,
    body: validateCreateApplicationBody,
  }),
  requireProjectRole(PROJECT_ROLES.ADMIN),
  applicationController.createApplication
);

router.get(
  '/',
  validateRequest({ params: validateProjectIdParam }),
  requireProjectRole(PROJECT_ROLES.VIEWER),
  applicationController.listApplications
);

router.get(
  '/:applicationId',
  validateRequest({ params: validateApplicationIdParams }),
  requireProjectRole(PROJECT_ROLES.VIEWER),
  applicationController.getApplication
);

router.patch(
  '/:applicationId',
  validateRequest({
    params: validateApplicationIdParams,
    body: validateUpdateApplicationBody,
  }),
  requireProjectRole(PROJECT_ROLES.ADMIN),
  applicationController.updateApplication
);

router.post(
  '/:applicationId/environments',
  validateRequest({
    params: validateApplicationIdParams,
    body: validateCreateEnvironmentBody,
  }),
  requireProjectRole(PROJECT_ROLES.ADMIN),
  applicationController.createEnvironment
);

router.get(
  '/:applicationId/environments',
  validateRequest({ params: validateApplicationIdParams }),
  requireProjectRole(PROJECT_ROLES.VIEWER),
  applicationController.listEnvironments
);

router.patch(
  '/:applicationId/environments/:environmentId',
  validateRequest({
    params: validateEnvironmentIdParams,
    body: validateUpdateEnvironmentBody,
  }),
  requireProjectRole(PROJECT_ROLES.ADMIN),
  applicationController.updateEnvironment
);

router.post(
  '/:applicationId/environments/:environmentId/health-check',
  validateRequest({ params: validateEnvironmentIdParams }),
  requireProjectRole(PROJECT_ROLES.MEMBER),
  applicationController.checkEnvironmentHealth
);

module.exports = router;
