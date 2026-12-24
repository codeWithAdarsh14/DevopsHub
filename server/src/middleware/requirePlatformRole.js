const AppError = require('../utils/appError');

function requirePlatformRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required.', 401));
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(new AppError('Insufficient platform permissions.', 403));
    }

    return next();
  };
}

module.exports = requirePlatformRole;
