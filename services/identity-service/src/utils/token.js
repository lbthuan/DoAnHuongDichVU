import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';
import { getRedisClient } from '../db/redis.js';

const memoryBlacklist = new Map();

/**
 * Ký Access Token chứa userId, role, storeId, sid (sessionId) và jti.
 */
export const signAccessToken = ({ userId, role, storeId = null, sessionId }) => {
  const jti = crypto.randomUUID();
  const payload = {
    userId,
    role,
    storeId: storeId ?? null,
    sid: sessionId,
    jti,
  };
  const token = jwt.sign(payload, config.jwt.secret, {
    expiresIn: config.jwt.accessExpiresIn,
  });
  return { token, jti };
};

/**
 * Đọc jti/sid từ Authorization Bearer token (kể cả khi vừa hết hạn lúc logout).
 */
export const decodeBearerToken = (authHeader) => {
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) return null;

  try {
    return jwt.verify(rawToken, config.jwt.secret);
  } catch {
    const decoded = jwt.decode(rawToken);
    return decoded && typeof decoded === 'object' ? decoded : null;
  }
};

export const generateRefreshToken = () => `rt_${crypto.randomBytes(32).toString('hex')}`;

export const hashRefreshToken = (rawToken) =>
  crypto.createHash('sha256').update(String(rawToken)).digest('hex');

export const blacklistAccessToken = async (jti, expSeconds) => {
  if (!jti) return;
  const nowSec = Math.floor(Date.now() / 1000);
  const ttlSeconds = Number.isFinite(expSeconds) && expSeconds > nowSec ? expSeconds - nowSec : 900;

  memoryBlacklist.set(jti, Date.now() + ttlSeconds * 1000);

  try {
    const redis = await getRedisClient();
    if (redis?.isReady) {
      await redis.set(`bl:${jti}`, '1', { EX: ttlSeconds });
    }
  } catch {
    // Fallback in-memory vẫn ghi nhận nếu Redis không khả dụng
  }
};

export const isAccessTokenBlacklisted = async (jti) => {
  if (!jti) return false;
  const expMs = memoryBlacklist.get(jti);
  if (expMs !== undefined) {
    if (expMs > Date.now()) return true;
    memoryBlacklist.delete(jti);
  }
  try {
    const redis = await getRedisClient();
    if (!redis?.isReady) return false;
    return Boolean(await redis.get(`bl:${jti}`));
  } catch {
    return false;
  }
};

