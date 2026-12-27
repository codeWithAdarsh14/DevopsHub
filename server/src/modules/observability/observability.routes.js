const express = require('express');
const authMiddleware = require('../../middleware/authMiddleware');
const requireProjectRole = require('../../middleware/requireProjectRole');
const validateRequest = require('../../middleware/validateRequest');
const { PROJECT_ROLES } = require('../projects/project.permissions');
const { validateProjectIdParam } = require('../projects/project.validation');
const { getProjectObservabilitySummary } = require('./observability.service');
const { sendSuccess } = require('../../utils/apiResponse');

const router = express.Router({ mergeParams: true });

router.use(authMiddleware);

router.get(
  '/summary',
  validateRequest({ params: validateProjectIdParam }),
  requireProjectRole(PROJECT_ROLES.VIEWER),
  async (req, res, next) => {
    try {
      const summary = await getProjectObservabilitySummary(req.params.projectId);
      return sendSuccess(res, {
        message: 'Observability summary retrieved',
        data: { summary },
      });
    } catch (error) {
      return next(error);
    }
  }
);

module.exports = router;
