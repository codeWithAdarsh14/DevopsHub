const incidentService = require('./incident.service');
const { sendSuccess } = require('../../utils/apiResponse');

async function createIncident(req, res, next) {
  try {
    const incident = await incidentService.createIncident(
      req.params.projectId,
      req.user.id,
      req.body
    );
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Incident created',
      data: { incident },
    });
  } catch (error) {
    return next(error);
  }
}

async function listIncidents(req, res, next) {
  try {
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 20;
    const status =
      typeof req.query.status === 'string' && req.query.status.trim()
        ? req.query.status.trim().toUpperCase()
        : undefined;
    const severity =
      typeof req.query.severity === 'string' && req.query.severity.trim()
        ? req.query.severity.trim().toUpperCase()
        : undefined;
    const applicationId =
      typeof req.query.applicationId === 'string' && req.query.applicationId.trim()
        ? req.query.applicationId.trim()
        : undefined;
    const environmentId =
      typeof req.query.environmentId === 'string' && req.query.environmentId.trim()
        ? req.query.environmentId.trim()
        : undefined;

    const result = await incidentService.listIncidents(req.params.projectId, {
      page,
      limit,
      status,
      severity,
      applicationId,
      environmentId,
    });
    return sendSuccess(res, {
      message: 'Incidents retrieved',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

async function getIncident(req, res, next) {
  try {
    const incident = await incidentService.getIncidentById(
      req.params.projectId,
      req.params.incidentId
    );
    return sendSuccess(res, {
      message: 'Incident retrieved',
      data: { incident },
    });
  } catch (error) {
    return next(error);
  }
}

async function updateIncident(req, res, next) {
  try {
    const incident = await incidentService.updateIncident(
      req.params.projectId,
      req.params.incidentId,
      req.user.id,
      req.body
    );
    return sendSuccess(res, {
      message: 'Incident updated',
      data: { incident },
    });
  } catch (error) {
    return next(error);
  }
}

async function acknowledgeIncident(req, res, next) {
  try {
    const incident = await incidentService.acknowledgeIncident(
      req.params.projectId,
      req.params.incidentId,
      req.user.id
    );
    return sendSuccess(res, {
      message: 'Incident acknowledged',
      data: { incident },
    });
  } catch (error) {
    return next(error);
  }
}

async function resolveIncident(req, res, next) {
  try {
    const incident = await incidentService.resolveIncident(
      req.params.projectId,
      req.params.incidentId,
      req.user.id,
      req.body
    );
    return sendSuccess(res, {
      message: 'Incident resolved',
      data: { incident },
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  createIncident,
  listIncidents,
  getIncident,
  updateIncident,
  acknowledgeIncident,
  resolveIncident,
};
