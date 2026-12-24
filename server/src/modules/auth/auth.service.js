const bcrypt = require('bcryptjs');
const env = require('../../config/env');
const { prisma } = require('../../config/prisma');
const AppError = require('../../utils/appError');
const {
  signAccessToken,
  generateRefreshToken,
  hashToken,
} = require('../../utils/jwt');
const { SAFE_USER_SELECT } = require('../../middleware/authMiddleware');

let cachedDummyPasswordHash = null;
let cachedDummySaltRounds = null;

async function getDummyPasswordHash() {
  if (
    !cachedDummyPasswordHash ||
    cachedDummySaltRounds !== env.bcryptSaltRounds
  ) {
    cachedDummySaltRounds = env.bcryptSaltRounds;
    cachedDummyPasswordHash = await bcrypt.hash(
      'devopshub-dummy-password-for-timing-equalization',
      cachedDummySaltRounds
    );
  }
  return cachedDummyPasswordHash;
}

function getRefreshTokenExpiryDate() {
  const ms = env.refreshTokenExpiresDays * 24 * 60 * 60 * 1000;
  return new Date(Date.now() + ms);
}

async function createSessionTokens(userId, tx = prisma) {
  const accessToken = signAccessToken({ sub: userId });
  const refreshToken = generateRefreshToken();
  const tokenHash = hashToken(refreshToken);
  const expiresAt = getRefreshTokenExpiryDate();

  await tx.refreshToken.create({
    data: {
      userId,
      tokenHash,
      expiresAt,
    },
  });

  return {
    accessToken,
    refreshToken,
    expiresAt,
  };
}

async function register({ name, email, password }) {
  env.validateAuthConfig();

  const existingUser = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });

  if (existingUser) {
    throw new AppError('An account with this email already exists.', 409);
  }

  const passwordHash = await bcrypt.hash(password, env.bcryptSaltRounds);

  const result = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        name,
        email,
        passwordHash,
      },
      select: SAFE_USER_SELECT,
    });

    const tokens = await createSessionTokens(user.id, tx);
    return { user, ...tokens };
  });

  return result;
}

async function login({ email, password }) {
  env.validateAuthConfig();

  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      ...SAFE_USER_SELECT,
      passwordHash: true,
    },
  });

  const hashToCompare =
    user && user.passwordHash
      ? user.passwordHash
      : await getDummyPasswordHash();

  const isPasswordValid = await bcrypt.compare(password, hashToCompare);
  if (!user || !user.passwordHash || !isPasswordValid) {
    throw new AppError('Invalid email or password', 401);
  }

  const { passwordHash: _omitted, ...safeUser } = user;
  const tokens = await createSessionTokens(safeUser.id);

  return {
    user: safeUser,
    ...tokens,
  };
}

async function refreshSession(rawRefreshToken) {
  env.validateAuthConfig();

  if (!rawRefreshToken || typeof rawRefreshToken !== 'string') {
    throw new AppError('Refresh token is required.', 401);
  }

  const incomingHash = hashToken(rawRefreshToken);

  return prisma.$transaction(async (tx) => {
    const storedToken = await tx.refreshToken.findUnique({
      where: { tokenHash: incomingHash },
      select: {
        id: true,
        userId: true,
        expiresAt: true,
        revokedAt: true,
        user: {
          select: SAFE_USER_SELECT,
        },
      },
    });

    if (!storedToken) {
      throw new AppError('Invalid refresh token.', 401);
    }

    if (storedToken.revokedAt !== null) {
      throw new AppError('Refresh token has been revoked.', 401);
    }

    if (storedToken.expiresAt <= new Date()) {
      throw new AppError('Refresh token has expired.', 401);
    }

    // Atomic conditional revoke prevents concurrent refresh race conditions.
    const revoked = await tx.refreshToken.updateMany({
      where: {
        id: storedToken.id,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });

    if (revoked.count !== 1) {
      throw new AppError('Refresh token has already been used.', 401);
    }

    const tokens = await createSessionTokens(storedToken.userId, tx);

    return {
      user: storedToken.user,
      ...tokens,
    };
  });
}

async function logout(rawRefreshToken) {
  if (!rawRefreshToken || typeof rawRefreshToken !== 'string') {
    return;
  }

  const incomingHash = hashToken(rawRefreshToken);

  await prisma.refreshToken.updateMany({
    where: {
      tokenHash: incomingHash,
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
    },
  });
}

module.exports = {
  register,
  login,
  refreshSession,
  logout,
};
