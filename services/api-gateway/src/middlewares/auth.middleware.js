import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';
import { AppError } from '../utils/errors.js';
import { isTokenBlacklisted } from '../utils/redis.js';

const PUBLIC_ROUTES = [
  { method: 'GET', path: '/health' },
  { method: 'POST', path: '/api/v1/auth/login' },
  { method: 'POST', path: '/api/v1/auth/refresh' },
  { method: 'GET', path: '/soap/invoice' },
  { method: 'POST', path: '/soap/invoice' },
];

const isPublicRoute = (req) =>
  PUBLIC_ROUTES.some(
    (route) => route.method === req.method.toUpperCase() && route.path === req.path
  );

/**
 * Xác thực JWT tập trung tại API Gateway (FR-GW-02, NFR-03):
 * - Xóa triệt để các header nội bộ giả mạo từ client trên mọi request.
 * - Giải mã JWT và gắn X-User-Id, X-User-Role, X-Store-Id cho downstream service.
 */
export const createAuthMiddleware = ({
  jwtSecret = config.jwtSecret,
  isBlacklisted = isTokenBlacklisted,
} = {}) =>
  async (req, _res, next) => {
    try {
      delete req.headers['x-user-id'];
      delete req.headers['x-user-role'];
      delete req.headers['x-store-id'];

      if (req.method === 'OPTIONS' || isPublicRoute(req)) {
        return next();
      }

      const authHeader = req.headers.authorization;
      if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
        throw new AppError(
          401,
          'UNAUTHORIZED',
          'Thiếu hoặc sai định dạng Authorization Bearer token.'
        );
      }

      const token = authHeader.slice(7).trim();
      if (!token) {
        throw new AppError(401, 'UNAUTHORIZED', 'Access token không được để trống.');
      }

      let decoded;
      try {
        decoded = jwt.verify(token, jwtSecret);
      } catch (err) {
        if (err?.name === 'TokenExpiredError') {
          throw new AppError(401, 'TOKEN_EXPIRED', 'Phiên đăng nhập đã hết hạn.');
        }
        throw new AppError(401, 'INVALID_TOKEN', 'Token xác thực không hợp lệ.');
      }

      const tokenKey = decoded?.jti || token;
      if (await isBlacklisted(tokenKey)) {
        throw new AppError(401, 'TOKEN_REVOKED', 'Token đã bị thu hồi.');
      }

      const userId = decoded?.userId ?? decoded?.sub;
      const role = decoded?.role;
      const storeId = decoded?.storeId ?? null;

      if (!userId || !role) {
        throw new AppError(401, 'INVALID_TOKEN', 'Payload token thiếu thông tin định danh.');
      }

      req.user = { userId: String(userId), role: String(role), storeId };
      req.headers['x-user-id'] = String(userId);
      req.headers['x-user-role'] = String(role);
      if (storeId !== null && storeId !== undefined && String(storeId).trim() !== '') {
        req.headers['x-store-id'] = String(storeId);
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };

export const authMiddleware = createAuthMiddleware();
