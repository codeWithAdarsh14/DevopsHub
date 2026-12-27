const express = require('express');
const authMiddleware = require('../../middleware/authMiddleware');
const requireProjectRole = require('../../middleware/requireProjectRole');
const validateRequest = require('../../middleware/validateRequest');
const { PROJECT_ROLES } = require('./project.permissions');
const {
  validateProjectIdParam,
  validateMemberParams,
  validateCreateProjectBody,
  validateUpdateProjectBody,
  validateAddMemberBody,
  validateUpdateMemberRoleBody,
  validateTransferOwnershipBody,
  validateLinkRepositoryBody,
} = require('./project.validation');
const projectController = require('./project.controller');
const pipelineRoutes = require('../pipelines/pipeline.routes');
const applicationRoutes = require('../applications/application.routes');
const deploymentRoutes = require('../deployments/deployment.routes');
const incidentRoutes = require('../incidents/incident.routes');
const observabilityRoutes = require('../observability/observability.routes');

const router = express.Router();

// All project routes require authentication.
router.use(authMiddleware);

router.get('/', projectController.listProjects);

router.post(
  '/',
  validateRequest({ body: validateCreateProjectBody }),
  projectController.createProject
);

router.get(
  '/:projectId',
  validateRequest({ params: validateProjectIdParam }),
  requireProjectRole(PROJECT_ROLES.VIEWER),
  projectController.getProject
);

router.patch(
  '/:projectId',
  validateRequest({
    params: validateProjectIdParam,
    body: validateUpdateProjectBody,
  }),
  requireProjectRole(PROJECT_ROLES.ADMIN),
  projectController.updateProject
);

router.delete(
  '/:projectId',
  validateRequest({ params: validateProjectIdParam }),
  requireProjectRole(PROJECT_ROLES.OWNER),
  projectController.deleteProject
);

router.get(
  '/:projectId/members',
  validateRequest({ params: validateProjectIdParam }),
  requireProjectRole(PROJECT_ROLES.VIEWER),
  projectController.listMembers
);

router.post(
  '/:projectId/members',
  validateRequest({
    params: validateProjectIdParam,
    body: validateAddMemberBody,
  }),
  requireProjectRole(PROJECT_ROLES.ADMIN),
  projectController.addMember
);

router.patch(
  '/:projectId/members/:memberId',
  validateRequest({
    params: validateMemberParams,
    body: validateUpdateMemberRoleBody,
  }),
  requireProjectRole(PROJECT_ROLES.ADMIN),
  projectController.updateMemberRole
);

router.delete(
  '/:projectId/members/:memberId',
  validateRequest({ params: validateMemberParams }),
  requireProjectRole(PROJECT_ROLES.ADMIN),
  projectController.removeMember
);

router.post(
  '/:projectId/transfer-ownership',
  validateRequest({
    params: validateProjectIdParam,
    body: validateTransferOwnershipBody,
  }),
  requireProjectRole(PROJECT_ROLES.OWNER),
  projectController.transferOwnership
);

router.put(
  '/:projectId/repository',
  validateRequest({
    params: validateProjectIdParam,
    body: validateLinkRepositoryBody,
  }),
  requireProjectRole(PROJECT_ROLES.ADMIN),
  projectController.linkRepository
);

router.delete(
  '/:projectId/repository',
  validateRequest({ params: validateProjectIdParam }),
  requireProjectRole(PROJECT_ROLES.ADMIN),
  projectController.unlinkRepository
);

router.use('/:projectId/pipelines', pipelineRoutes);
router.use('/:projectId/applications', applicationRoutes);
router.use('/:projectId/deployments', deploymentRoutes);
router.use('/:projectId/incidents', incidentRoutes);
router.use('/:projectId/observability', observabilityRoutes);

module.exports = router;
