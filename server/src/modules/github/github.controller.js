const githubService = require('./github.service');
const { sendSuccess } = require('../../utils/apiResponse');

async function getInstallUrl(req, res, next) {
  try {
    const result = await githubService.createInstallationUrl(req.user.id);
    return sendSuccess(res, {
      message: 'GitHub App installation URL generated',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

async function handleInstallCallback(req, res, next) {
  try {
    const installation = await githubService.handleInstallationCallback({
      installationId: req.query.installation_id,
      setupAction: req.query.setup_action,
      state: req.query.state,
    });

    return sendSuccess(res, {
      message: 'GitHub App installation connected successfully',
      data: { installation },
    });
  } catch (error) {
    return next(error);
  }
}

async function listInstallations(req, res, next) {
  try {
    const installations = await githubService.listInstallationsForUser(
      req.user.id
    );
    return sendSuccess(res, {
      message: 'GitHub installations retrieved successfully',
      data: { installations },
    });
  } catch (error) {
    return next(error);
  }
}

async function syncInstallations(req, res, next) {
  try {
    const result = await githubService.syncInstallationsForUser(req.user.id);
    return sendSuccess(res, {
      message: 'GitHub installations synced successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

async function disconnectInstallation(req, res, next) {
  try {
    const installation = await githubService.disconnectInstallation(
      req.user.id,
      req.params.installationId
    );
    return sendSuccess(res, {
      message: 'GitHub installation disconnected locally',
      data: { installation },
    });
  } catch (error) {
    return next(error);
  }
}

async function listInstallationRepositories(req, res, next) {
  try {
    const page = Number(req.query.page) || 1;
    const perPage = Number(req.query.per_page) || 30;
    const result = await githubService.listInstallationRepositories(
      req.user.id,
      req.params.installationId,
      { page, perPage }
    );
    return sendSuccess(res, {
      message: 'GitHub installation repositories retrieved successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getInstallUrl,
  handleInstallCallback,
  listInstallations,
  syncInstallations,
  disconnectInstallation,
  listInstallationRepositories,
};
