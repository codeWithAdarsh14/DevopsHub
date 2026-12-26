const express = require('express');
const authMiddleware = require('../../middleware/authMiddleware');
const requireProjectRole = require('../../middleware/requireProjectRole');
const validateRequest = require('../../middleware/validateRequest');
const { PROJECT_ROLES } = require('../projects/project.permissions');
const { validateProjectIdParam } = require('../projects/project.validation');
const {
  validateDeploymentIdParams,
  validateCreateDeploymentBody,
  validateListDeploymentsQuery,
  validateUpdateDeploymentStatusBody,
  validateRollbackBody,
} = require('./deployment.validation');
const deploymentController = require('./deployment.controller');

const router = express.Router({ mergeParams: true });

router.use(authMiddleware);

router.post(
  '/',
  validateRequest({
    params: validateProjectIdParam,
    body: validateCreateDeploymentBody,
  }),
  requireProjectRole(PROJECT_ROLES.MEMBER),
  deploymentController.createDeployment
);

router.get(
  '/',
  validateRequest({
    params: validateProjectIdParam,
    query: validateListDeploymentsQuery,
  }),
  requireProjectRole(PROJECT_ROLES.VIEWER),
  deploymentController.listDeployments
);

router.get(
  '/:deploymentId',
  validateRequest({ params: validateDeploymentIdParams }),
  requireProjectRole(PROJECT_ROLES.VIEWER),
  deploymentController.getDeployment
);

router.patch(
  '/:deploymentId/status',
  validateRequest({
    params: validateDeploymentIdParams,
    body: validateUpdateDeploymentStatusBody,
  }),
  requireProjectRole(PROJECT_ROLES.MEMBER),
  deploymentController.updateDeploymentStatus
);

router.post(
  '/:deploymentId/rollback',
  validateRequest({
    params: validateDeploymentIdParams,
    body: validateRollbackBody,
  }),
  requireProjectRole(PROJECT_ROLES.ADMIN),
  deploymentController.createRollback
);

module.exports = router;
