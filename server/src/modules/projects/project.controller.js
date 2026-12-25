const projectService = require('./project.service');
const { sendSuccess } = require('../../utils/apiResponse');

async function listProjects(req, res, next) {
  try {
    const projects = await projectService.listProjectsForUser(req.user.id);
    return sendSuccess(res, {
      message: 'Projects retrieved successfully',
      data: { projects },
    });
  } catch (error) {
    return next(error);
  }
}

async function createProject(req, res, next) {
  try {
    const project = await projectService.createProject(req.user.id, req.body);
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Project created successfully',
      data: { project },
    });
  } catch (error) {
    return next(error);
  }
}

async function getProject(req, res, next) {
  try {
    const project = await projectService.getProjectById(
      req.params.projectId,
      req.projectMembership.role
    );
    return sendSuccess(res, {
      message: 'Project retrieved successfully',
      data: { project },
    });
  } catch (error) {
    return next(error);
  }
}

async function updateProject(req, res, next) {
  try {
    const project = await projectService.updateProject(
      req.params.projectId,
      req.body
    );
    return sendSuccess(res, {
      message: 'Project updated successfully',
      data: { project },
    });
  } catch (error) {
    return next(error);
  }
}

async function deleteProject(req, res, next) {
  try {
    await projectService.deleteProject(req.params.projectId);
    return sendSuccess(res, {
      message: 'Project deleted successfully',
      data: null,
    });
  } catch (error) {
    return next(error);
  }
}

async function listMembers(req, res, next) {
  try {
    const members = await projectService.listMembers(req.params.projectId);
    return sendSuccess(res, {
      message: 'Project members retrieved successfully',
      data: { members },
    });
  } catch (error) {
    return next(error);
  }
}

async function addMember(req, res, next) {
  try {
    const member = await projectService.addMember(
      req.params.projectId,
      req.projectMembership.role,
      req.body
    );
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Project member added successfully',
      data: { member },
    });
  } catch (error) {
    return next(error);
  }
}

async function updateMemberRole(req, res, next) {
  try {
    const member = await projectService.updateMemberRole(
      req.params.projectId,
      req.params.memberId,
      req.projectMembership.role,
      req.body.role
    );
    return sendSuccess(res, {
      message: 'Project member role updated successfully',
      data: { member },
    });
  } catch (error) {
    return next(error);
  }
}

async function removeMember(req, res, next) {
  try {
    await projectService.removeMember(
      req.params.projectId,
      req.params.memberId,
      req.projectMembership.role
    );
    return sendSuccess(res, {
      message: 'Project member removed successfully',
      data: null,
    });
  } catch (error) {
    return next(error);
  }
}

async function transferOwnership(req, res, next) {
  try {
    const project = await projectService.transferOwnership(
      req.params.projectId,
      req.user.id,
      req.body.newOwnerUserId
    );
    return sendSuccess(res, {
      message: 'Project ownership transferred successfully',
      data: { project },
    });
  } catch (error) {
    return next(error);
  }
}

async function linkRepository(req, res, next) {
  try {
    const project = await projectService.linkProjectRepository(
      req.params.projectId,
      req.user.id,
      req.body
    );
    return sendSuccess(res, {
      message: 'GitHub repository linked successfully',
      data: { project },
    });
  } catch (error) {
    return next(error);
  }
}

async function unlinkRepository(req, res, next) {
  try {
    const project = await projectService.unlinkProjectRepository(
      req.params.projectId
    );
    return sendSuccess(res, {
      message: 'GitHub repository unlinked successfully',
      data: { project },
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  listProjects,
  createProject,
  getProject,
  updateProject,
  deleteProject,
  listMembers,
  addMember,
  updateMemberRole,
  removeMember,
  transferOwnership,
  linkRepository,
  unlinkRepository,
};
