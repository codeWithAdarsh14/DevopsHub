const express = require('express');
const authMiddleware = require('../../middleware/authMiddleware');
const requireProjectRole = require('../../middleware/requireProjectRole');
const validateRequest = require('../../middleware/validateRequest');
const { PROJECT_ROLES } = require('../projects/project.permissions');
const { validateProjectIdParam } = require('../projects/project.validation');
const {
  validateIncidentIdParams,
  validateCreateIncidentBody,
  validateUpdateIncidentBody,
  validateListIncidentsQuery,
  validateResolveIncidentBody,
} = require('./incident.validation');
const incidentController = require('./incident.controller');

const router = express.Router({ mergeParams: true });

router.use(authMiddleware);

router.post(
  '/',
  validateRequest({
    params: validateProjectIdParam,
    body: validateCreateIncidentBody,
  }),
  requireProjectRole(PROJECT_ROLES.MEMBER),
  incidentController.createIncident
);

router.get(
  '/',
  validateRequest({
    params: validateProjectIdParam,
    query: validateListIncidentsQuery,
  }),
  requireProjectRole(PROJECT_ROLES.VIEWER),
  incidentController.listIncidents
);

router.get(
  '/:incidentId',
  validateRequest({ params: validateIncidentIdParams }),
  requireProjectRole(PROJECT_ROLES.VIEWER),
  incidentController.getIncident
);

router.patch(
  '/:incidentId',
  validateRequest({
    params: validateIncidentIdParams,
    body: validateUpdateIncidentBody,
  }),
  requireProjectRole(PROJECT_ROLES.MEMBER),
  incidentController.updateIncident
);

router.post(
  '/:incidentId/acknowledge',
  validateRequest({ params: validateIncidentIdParams }),
  requireProjectRole(PROJECT_ROLES.MEMBER),
  incidentController.acknowledgeIncident
);

router.post(
  '/:incidentId/resolve',
  validateRequest({
    params: validateIncidentIdParams,
    body: validateResolveIncidentBody,
  }),
  requireProjectRole(PROJECT_ROLES.MEMBER),
  incidentController.resolveIncident
);

module.exports = router;
