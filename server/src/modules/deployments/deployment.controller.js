const deploymentService = require('./deployment.service');
const { sendSuccess } = require('../../utils/apiResponse');

async function createDeployment(req, res, next) {
  try {
    const deployment = await deploymentService.createDeployment(
      req.params.projectId,
      req.user.id,
      req.body
    );
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Deployment created',
      data: { deployment },
    });
  } catch (error) {
    return next(error);
  }
}

async function listDeployments(req, res, next) {
  try {
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 20;
    const applicationId =
      typeof req.query.applicationId === 'string' && req.query.applicationId.trim()
        ? req.query.applicationId.trim()
        : undefined;
    const environmentId =
      typeof req.query.environmentId === 'string' && req.query.environmentId.trim()
        ? req.query.environmentId.trim()
        : undefined;
    const status =
      typeof req.query.status === 'string' && req.query.status.trim()
        ? req.query.status.trim().toUpperCase()
        : undefined;

    const result = await deploymentService.listDeployments(req.params.projectId, {
      page,
      limit,
      applicationId,
      environmentId,
      status,
    });
    return sendSuccess(res, {
      message: 'Deployments retrieved',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

async function getDeployment(req, res, next) {
  try {
    const deployment = await deploymentService.getDeploymentById(
      req.params.projectId,
      req.params.deploymentId
    );
    return sendSuccess(res, {
      message: 'Deployment retrieved',
      data: { deployment },
    });
  } catch (error) {
    return next(error);
  }
}

async function updateDeploymentStatus(req, res, next) {
  try {
    const deployment = await deploymentService.updateDeploymentStatus(
      req.params.projectId,
      req.params.deploymentId,
      req.user.id,
      req.body.status
    );
    return sendSuccess(res, {
      message: 'Deployment status updated',
      data: { deployment },
    });
  } catch (error) {
    return next(error);
  }
}

async function createRollback(req, res, next) {
  try {
    const rollback = await deploymentService.createRollbackRequest(
      req.params.projectId,
      req.params.deploymentId,
      req.user.id,
      req.body
    );
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Rollback request created',
      data: { deployment: rollback },
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  createDeployment,
  listDeployments,
  getDeployment,
  updateDeploymentStatus,
  createRollback,
};
