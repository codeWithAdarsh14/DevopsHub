const { prisma } = require('../config/prisma');
const AppError = require('../utils/appError');
const { isValidUuid } = require('../utils/validators');
const {
  hasRequiredProjectRole,
} = require('../modules/projects/project.permissions');

/**
 * Enforces project-level membership and role permissions.
 * IMPORTANT: SUPER_ADMIN does NOT automatically bypass project membership checks.
 */
function requireProjectRole(minimumRole = 'VIEWER') {
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return next(new AppError('Authentication required.', 401));
      }

      const projectId = req.params.projectId;
      if (!isValidUuid(projectId)) {
        return next(new AppError('Invalid project ID format.', 400));
      }

      const membership = await prisma.projectMember.findUnique({
        where: {
          projectId_userId: {
            projectId,
            userId: req.user.id,
          },
        },
        select: {
          id: true,
          projectId: true,
          userId: true,
          role: true,
        },
      });

      // Return 404 when not a member (or project does not exist) to avoid resource-existence leakage.
      if (!membership) {
        return next(new AppError('Project not found.', 404));
      }

      if (!hasRequiredProjectRole(membership.role, minimumRole)) {
        return next(new AppError('Insufficient project permissions.', 403));
      }

      req.projectMembership = membership;
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = requireProjectRole;
