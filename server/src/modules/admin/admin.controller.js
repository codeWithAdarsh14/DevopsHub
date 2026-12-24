const adminService = require('./admin.service');
const { sendSuccess } = require('../../utils/apiResponse');

async function listUsers(req, res, next) {
  try {
    const users = await adminService.listUsers(req.user.id);
    return sendSuccess(res, {
      message: 'Users retrieved successfully',
      data: { users },
    });
  } catch (error) {
    return next(error);
  }
}

async function listProjects(req, res, next) {
  try {
    const projects = await adminService.listProjects(req.user.id);
    return sendSuccess(res, {
      message: 'Projects retrieved successfully',
      data: { projects },
    });
  } catch (error) {
    return next(error);
  }
}

async function listAuditLogs(req, res, next) {
  try {
    const logs = await adminService.listAuditLogs();
    return sendSuccess(res, {
      message: 'Audit logs retrieved successfully',
      data: { logs },
    });
  } catch (error) {
    return next(error);
  }
}

async function updateUserPlatformRole(req, res, next) {
  try {
    const user = await adminService.updateUserPlatformRole(
      req.user.id,
      req.params.userId,
      req.body.role
    );
    return sendSuccess(res, {
      message: 'User platform role updated successfully',
      data: { user },
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  listUsers,
  listProjects,
  listAuditLogs,
  updateUserPlatformRole,
};
