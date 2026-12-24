const { prisma } = require('../config/prisma');
const AppError = require('../utils/appError');
const { verifyAccessToken } = require('../utils/jwt');

const SAFE_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  githubUserId: true,
  githubUsername: true,
  avatarUrl: true,
  createdAt: true,
  updatedAt: true,
};

async function authMiddleware(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next(new AppError('Authentication required.', 401));
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      return next(new AppError('Authentication required.', 401));
    }

    let decoded;
    try {
      decoded = verifyAccessToken(token);
    } catch (error) {
      if (error.name === 'TokenExpiredError') {
        return next(new AppError('Access token has expired.', 401));
      }
      return next(new AppError('Invalid access token.', 401));
    }

    if (!decoded || typeof decoded.sub !== 'string') {
      return next(new AppError('Invalid access token.', 401));
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.sub },
      select: SAFE_USER_SELECT,
    });

    if (!user) {
      return next(new AppError('Authentication required.', 401));
    }

    req.user = user;
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = authMiddleware;
module.exports.SAFE_USER_SELECT = SAFE_USER_SELECT;
