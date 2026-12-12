import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { config } from '../config/index.js';
import { withTransaction } from '../db/connection.js';
import { sessionRepository } from '../repositories/session.repository.js';
import { userRepository } from '../repositories/user.repository.js';
import { AppError } from '../utils/errors.js';
import {
  blacklistAccessToken,
  generateRefreshToken,
  hashRefreshToken,
  signAccessToken,
} from '../utils/token.js';

const DUMMY_BCRYPT_HASH = '$2a$10$Xj5/9Zk8F7DPA14pbGjnduKSMLDWF2uTxpAv1Ypk0o1H/Ukg.sDxy';
const INVALID_LOGIN_MESSAGE = 'Tên đăng nhập hoặc mật khẩu không chính xác';

const toPublicUser = (user) => ({
  userId: user.userId,
  username: user.username,
  email: user.email,
  fullName: user.fullName,
  phone: user.phone ?? null,
  role: user.role,
  storeId: user.storeId ?? null,
  storeName: user.storeName ?? null,
  status: user.status,
});

export const createAuthService = ({
  userRepo = userRepository,
  sessionRepo = sessionRepository,
  runInTx = withTransaction,
} = {}) => ({
  async login({ username, email, password, clientPlatform = 'web' } = {}) {
    const identifier = String(username || email || '').trim();
    const rawPassword = typeof password === 'string' ? password : '';

    if (!identifier || !rawPassword) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Vui lòng nhập tên đăng nhập và mật khẩu.');
    }

    const user = await userRepo.findByIdentifierWithPassword(identifier);
    if (!user) {
      await bcrypt.compare(rawPassword, DUMMY_BCRYPT_HASH);
      throw new AppError(401, 'INVALID_CREDENTIALS', INVALID_LOGIN_MESSAGE);
    }

    const passwordMatched = await bcrypt.compare(rawPassword, user.passwordHash);
    if (!passwordMatched) {
      throw new AppError(401, 'INVALID_CREDENTIALS', INVALID_LOGIN_MESSAGE);
    }

    if (user.status !== 'ACTIVE') {
      throw new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản đã bị vô hiệu hóa.');
    }

    const platform = clientPlatform === 'mobile' ? 'mobile' : 'web';
    const sessionId = `ses_${crypto.randomUUID()}`;
    const rawRefreshToken = generateRefreshToken();
    const refreshTokenId = `rt_${crypto.randomUUID()}`;
    const refreshExpiresAt = new Date(Date.now() + config.jwt.refreshTtlMs);

    await runInTx(async (tx) => {
      await sessionRepo.createSession(
        {
          id: sessionId,
          userId: user.userId,
          storeId: user.storeId ?? null,
          role: user.role,
          clientPlatform: platform,
        },
        tx
      );

      await sessionRepo.createRefreshToken(
        {
          id: refreshTokenId,
          userId: user.userId,
          sessionId,
          tokenHash: hashRefreshToken(rawRefreshToken),
          expiresAt: refreshExpiresAt,
        },
        tx
      );
    });

    const { token: accessToken } = signAccessToken({
      userId: user.userId,
      role: user.role,
      storeId: user.storeId ?? null,
      sessionId,
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      tokenType: 'Bearer',
      expiresIn: config.jwt.accessExpiresIn,
      sessionId,
      user: toPublicUser(user),
    };
  },

  async logout({ userId, sessionId, refreshToken, bearerPayload } = {}) {
    let targetSessionId = sessionId || bearerPayload?.sid || null;
    let refreshRecord = null;

    if (refreshToken) {
      refreshRecord = await sessionRepo.findRefreshTokenWithSession(
        hashRefreshToken(refreshToken)
      );
      if (!targetSessionId && refreshRecord?.userId === userId) {
        targetSessionId = refreshRecord.sessionId;
      }
    }

    if (!targetSessionId && userId) {
      const latestOpen = await sessionRepo.findLatestOpenSessionByUser(userId);
      targetSessionId = latestOpen?.sessionId ?? null;
    }

    const closedSession = await runInTx(async (tx) => {
      if (refreshRecord && !refreshRecord.revokedAt && refreshRecord.userId === userId) {
        await sessionRepo.revokeRefreshTokenById(refreshRecord.id, tx);
      }
      if (targetSessionId) {
        return sessionRepo.closeSession(targetSessionId, userId, tx);
      }
      return null;
    });

    if (bearerPayload?.jti) {
      await blacklistAccessToken(bearerPayload.jti, bearerPayload.exp);
    }

    return {
      loggedOut: true,
      sessionId: targetSessionId,
      logoutAt: closedSession?.logoutAt ?? new Date().toISOString(),
    };
  },

  async refresh({ refreshToken } = {}) {
    const rawToken = typeof refreshToken === 'string' ? refreshToken.trim() : '';
    if (!rawToken) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Thiếu refreshToken.');
    }

    const record = await sessionRepo.findRefreshTokenWithSession(hashRefreshToken(rawToken));
    if (!record) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token không hợp lệ.');
    }

    if (record.revokedAt || record.sessionLogoutAt) {
      throw new AppError(401, 'REFRESH_TOKEN_REVOKED', 'Phiên đăng nhập đã kết thúc hoặc token đã bị thu hồi.');
    }

    if (new Date(record.expiresAt).getTime() <= Date.now()) {
      throw new AppError(401, 'REFRESH_TOKEN_EXPIRED', 'Refresh token đã hết hạn.');
    }

    if (record.user.status !== 'ACTIVE') {
      throw new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản đã bị vô hiệu hóa.');
    }

    const newRawRefreshToken = generateRefreshToken();
    const newRefreshTokenId = `rt_${crypto.randomUUID()}`;
    const refreshExpiresAt = new Date(Date.now() + config.jwt.refreshTtlMs);

    await runInTx(async (tx) => {
      const revoked = await sessionRepo.revokeRefreshTokenById(record.id, tx);
      if (!revoked) {
        throw new AppError(401, 'REFRESH_TOKEN_REVOKED', 'Refresh token đã được sử dụng hoặc thu hồi.');
      }

      await sessionRepo.createRefreshToken(
        {
          id: newRefreshTokenId,
          userId: record.userId,
          sessionId: record.sessionId,
          tokenHash: hashRefreshToken(newRawRefreshToken),
          expiresAt: refreshExpiresAt,
        },
        tx
      );

      await sessionRepo.updateHeartbeat(record.sessionId, record.userId, tx);
    });

    const { token: accessToken } = signAccessToken({
      userId: record.user.userId,
      role: record.user.role,
      storeId: record.user.storeId ?? null,
      sessionId: record.sessionId,
    });

    return {
      accessToken,
      refreshToken: newRawRefreshToken,
      tokenType: 'Bearer',
      expiresIn: config.jwt.accessExpiresIn,
      sessionId: record.sessionId,
      user: toPublicUser(record.user),
    };
  },

  async heartbeat({ userId, sessionId, bearerPayload } = {}) {
    let targetSessionId = sessionId || bearerPayload?.sid || null;
    if (!targetSessionId) {
      const latestOpen = await sessionRepo.findLatestOpenSessionByUser(userId);
      targetSessionId = latestOpen?.sessionId ?? null;
    }

    if (!targetSessionId) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'Không tìm thấy phiên làm việc đang mở.');
    }

    const session = await sessionRepo.findSessionById(targetSessionId);
    if (!session || session.userId !== userId) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'Phiên làm việc không tồn tại.');
    }
    if (session.logoutAt) {
      throw new AppError(401, 'SESSION_CLOSED', 'Phiên làm việc đã đăng xuất.');
    }

    const updated = await sessionRepo.updateHeartbeat(targetSessionId, userId);
    if (!updated) {
      throw new AppError(401, 'SESSION_CLOSED', 'Không thể cập nhật heartbeat cho phiên đã đóng.');
    }

    return {
      sessionId: updated.sessionId,
      userId: updated.userId,
      storeId: updated.storeId,
      lastActiveAt: updated.lastActiveAt,
    };
  },

  async getMe(userId) {
    const user = await userRepo.findById(userId);
    if (!user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Tài khoản không tồn tại hoặc phiên không hợp lệ.');
    }
    if (user.status !== 'ACTIVE') {
      throw new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản đã bị vô hiệu hóa.');
    }
    return toPublicUser(user);
  },
});

export const authService = createAuthService();
