const express = require('express');
const authMiddleware = require('../../middleware/authMiddleware');
const requireProjectRole = require('../../middleware/requireProjectRole');
const validateRequest = require('../../middleware/validateRequest');
const { PROJECT_ROLES } = require('../projects/project.permissions');
const { validateProjectIdParam } = require('../projects/project.validation');
const {
  validatePipelineIdParams,
  validateExecutionIdParams,
  validateListExecutionsQuery,
  validateCreatePipelineBody,
  validateUpdatePipelineBody,
} = require('./pipeline.validation');
const pipelineController = require('./pipeline.controller');

const router = express.Router({ mergeParams: true });

router.use(authMiddleware);

router.post(
  '/',
  validateRequest({
    params: validateProjectIdParam,
    body: validateCreatePipelineBody,
  }),
  requireProjectRole(PROJECT_ROLES.ADMIN),
  pipelineController.createPipeline
);

router.get(
  '/',
  validateRequest({ params: validateProjectIdParam }),
  requireProjectRole(PROJECT_ROLES.VIEWER),
  pipelineController.listPipelines
);

router.get(
  '/:pipelineId',
  validateRequest({ params: validatePipelineIdParams }),
  requireProjectRole(PROJECT_ROLES.VIEWER),
  pipelineController.getPipeline
);

router.patch(
  '/:pipelineId',
  validateRequest({
    params: validatePipelineIdParams,
    body: validateUpdatePipelineBody,
  }),
  requireProjectRole(PROJECT_ROLES.ADMIN),
  pipelineController.updatePipeline
);

router.delete(
  '/:pipelineId',
  validateRequest({ params: validatePipelineIdParams }),
  requireProjectRole(PROJECT_ROLES.ADMIN),
  pipelineController.deactivatePipeline
);

router.get(
  '/:pipelineId/executions',
  validateRequest({
    params: validatePipelineIdParams,
    query: validateListExecutionsQuery,
  }),
  requireProjectRole(PROJECT_ROLES.VIEWER),
  pipelineController.listExecutions
);

router.get(
  '/:pipelineId/executions/:executionId',
  validateRequest({ params: validateExecutionIdParams }),
  requireProjectRole(PROJECT_ROLES.VIEWER),
  pipelineController.getExecution
);

module.exports = router;

