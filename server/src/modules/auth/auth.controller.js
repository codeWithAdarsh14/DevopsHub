const env = require('../../config/env');
const authService = require('./auth.service');
const { sendSuccess } = require('../../utils/apiResponse');

const REFRESH_COOKIE_NAME = 'refreshToken';

function getRefreshCookieOptions() {
  const isProd = env.nodeEnv === 'production';
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    path: '/api/auth',
    maxAge: env.refreshTokenExpiresDays * 24 * 60 * 60 * 1000,
  };
}

function getClearRefreshCookieOptions() {
  const isProd = env.nodeEnv === 'production';
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    path: '/api/auth',
  };
}

async function register(req, res, next) {
  try {
    const result = await authService.register(req.body);
    res.cookie(
      REFRESH_COOKIE_NAME,
      result.refreshToken,
      getRefreshCookieOptions()
    );

    return sendSuccess(res, {
      statusCode: 201,
      message: 'User registered successfully',
      data: {
        user: result.user,
        accessToken: result.accessToken,
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function login(req, res, next) {
  try {
    const result = await authService.login(req.body);
    res.cookie(
      REFRESH_COOKIE_NAME,
      result.refreshToken,
      getRefreshCookieOptions()
    );

    return sendSuccess(res, {
      message: 'Login successful',
      data: {
        user: result.user,
        accessToken: result.accessToken,
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function refresh(req, res, next) {
  try {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    const result = await authService.refreshSession(rawRefreshToken);

    res.cookie(
      REFRESH_COOKIE_NAME,
      result.refreshToken,
      getRefreshCookieOptions()
    );

    return sendSuccess(res, {
      message: 'Token refreshed successfully',
      data: {
        user: result.user,
        accessToken: result.accessToken,
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function logout(req, res, next) {
  try {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    await authService.logout(rawRefreshToken);
    res.clearCookie(REFRESH_COOKIE_NAME, getClearRefreshCookieOptions());

    return sendSuccess(res, {
      message:
        'Logged out successfully. Existing access tokens remain valid until expiry.',
      data: null,
    });
  } catch (error) {
    return next(error);
  }
}

function me(req, res) {
  return sendSuccess(res, {
    message: 'Authenticated user retrieved successfully',
    data: {
      user: req.user,
    },
  });
}

async function updateMe(req, res, next) {
  try {
    const user = await authService.updateProfile(req.user.id, req.body);
    return sendSuccess(res, {
      message: 'Profile updated successfully',
      data: { user },
    });
  } catch (error) {
    return next(error);
  }
}

async function changePassword(req, res, next) {
  try {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    await authService.changePassword(req.user.id, req.body, rawRefreshToken);
    return sendSuccess(res, {
      message: 'Password updated successfully. Other active sessions have been revoked.',
      data: null,
    });
  } catch (error) {
    return next(error);
  }
}

async function listSessions(req, res, next) {
  try {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    const sessions = await authService.listActiveSessions(
      req.user.id,
      rawRefreshToken
    );
    return sendSuccess(res, {
      message: 'Active sessions retrieved successfully',
      data: { sessions },
    });
  } catch (error) {
    return next(error);
  }
}

async function revokeOtherSessions(req, res, next) {
  try {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    const result = await authService.revokeOtherSessions(
      req.user.id,
      rawRefreshToken
    );
    return sendSuccess(res, {
      message: 'Other active sessions revoked successfully',
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  REFRESH_COOKIE_NAME,
  register,
  login,
  refresh,
  logout,
  me,
  updateMe,
  changePassword,
  listSessions,
  revokeOtherSessions,
};
