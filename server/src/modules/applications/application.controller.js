const applicationService = require('./application.service');
const { sendSuccess } = require('../../utils/apiResponse');

async function createApplication(req, res, next) {
  try {
    const application = await applicationService.createApplication(
      req.params.projectId,
      req.body
    );
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Application created',
      data: { application },
    });
  } catch (error) {
    return next(error);
  }
}

async function listApplications(req, res, next) {
  try {
    const applications = await applicationService.listApplications(
      req.params.projectId
    );
    return sendSuccess(res, {
      message: 'Applications retrieved',
      data: { applications },
    });
  } catch (error) {
    return next(error);
  }
}

async function getApplication(req, res, next) {
  try {
    const application = await applicationService.getApplicationById(
      req.params.projectId,
      req.params.applicationId
    );
    return sendSuccess(res, {
      message: 'Application retrieved',
      data: { application },
    });
  } catch (error) {
    return next(error);
  }
}

async function updateApplication(req, res, next) {
  try {
    const application = await applicationService.updateApplication(
      req.params.projectId,
      req.params.applicationId,
      req.body
    );
    return sendSuccess(res, {
      message: 'Application updated',
      data: { application },
    });
  } catch (error) {
    return next(error);
  }
}

async function createEnvironment(req, res, next) {
  try {
    const environment = await applicationService.createEnvironment(
      req.params.projectId,
      req.params.applicationId,
      req.body
    );
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Environment created',
      data: { environment },
    });
  } catch (error) {
    return next(error);
  }
}

async function listEnvironments(req, res, next) {
  try {
    const environments = await applicationService.listEnvironments(
      req.params.projectId,
      req.params.applicationId
    );
    return sendSuccess(res, {
      message: 'Environments retrieved',
      data: { environments },
    });
  } catch (error) {
    return next(error);
  }
}

async function updateEnvironment(req, res, next) {
  try {
    const environment = await applicationService.updateEnvironment(
      req.params.projectId,
      req.params.applicationId,
      req.params.environmentId,
      req.body
    );
    return sendSuccess(res, {
      message: 'Environment updated',
      data: { environment },
    });
  } catch (error) {
    return next(error);
  }
}

async function checkEnvironmentHealth(req, res, next) {
  try {
    const health = await applicationService.runEnvironmentHealthCheck(
      req.params.projectId,
      req.params.applicationId,
      req.params.environmentId
    );
    return sendSuccess(res, {
      message: 'Environment health check completed',
      data: { health },
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  createApplication,
  listApplications,
  getApplication,
  updateApplication,
  createEnvironment,
  listEnvironments,
  updateEnvironment,
  checkEnvironmentHealth,
};
