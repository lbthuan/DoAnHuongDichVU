/**
 * Ứng dụng HTTP dùng chung cho mọi microservice: router + xác thực + envelope JSON.
 * Không framework ngoài — chỉ node:http. Mỗi service truyền nhóm route của mình
 * vào `registerRoutes`, nhờ vậy request/response giữ nguyên một khuôn.
 */
import { getDatabase } from './db/connection.mjs';
import { createRouter } from './http/router.mjs';
import { corsHeaders, sendError, sendSuccess } from './http/respond.mjs';
import { authenticate, assertRequestPermission } from './middleware/auth.mjs';
import { AppError } from './utils/errors.mjs';

const startedAt = Date.now();
const loginFailures = new Map();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;

/** IP thật của client: gateway chuyển tiếp qua X-Forwarded-For. */
const clientAddress = (req) =>
  (req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() ||
  req.socket?.remoteAddress ||
  'unknown';

export const createApp = ({ name, registerRoutes }) => {
  const db = getDatabase();
  const router = createRouter();
  registerRoutes(router);

  return async (req, res) => {
    const origin = req.headers.origin ?? '';
    const method = req.method ?? 'GET';

    if (method === 'OPTIONS') {
      res.writeHead(204, corsHeaders(origin));
      res.end();
      return;
    }

    try {
      let url;
      try {
        url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      } catch {
        throw new AppError(400, 'VALIDATION_ERROR', 'Đường dẫn không hợp lệ.');
      }
      const { pathname } = url;

      // Health check cho API Gateway và monitoring (đặc tả: mỗi service có GET /health).
      if ((pathname === '/health' || pathname === '/api/health') && method === 'GET') {
        sendSuccess(
          res,
          {
            data: {
              status: 'ok',
              service: name,
              database: 'connected',
              uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
            },
          },
          origin
        );
        return;
      }

      const { route, params, methodNotAllowed, badRequest } = router.match(method, pathname);
      if (badRequest) throw new AppError(400, 'VALIDATION_ERROR', 'Đường dẫn chứa mã hoá không hợp lệ.');
      if (!route) {
        throw methodNotAllowed
          ? new AppError(405, 'METHOD_NOT_ALLOWED', 'Method không hợp lệ.')
          : new AppError(404, 'NOT_FOUND', 'Không tìm thấy endpoint.');
      }

      const auth = route.public ? null : await authenticate(db, req);
      if (auth) await assertRequestPermission(db, auth, route);
      const query = Object.fromEntries(url.searchParams.entries());
      const loginKey = pathname === '/api/auth/login' ? clientAddress(req) : null;
      if (loginKey) {
        const attempt = loginFailures.get(loginKey);
        if (attempt && attempt.expiresAt > Date.now() && attempt.count >= LOGIN_MAX_FAILURES) {
          throw new AppError(429, 'LOGIN_RATE_LIMITED', 'Quá nhiều lần đăng nhập thất bại. Vui lòng thử lại sau 15 phút.');
        }
      }
      let result;
      try {
        result = await route.handler({ db, req, url, query, params, auth });
        if (loginKey) loginFailures.delete(loginKey);
      } catch (error) {
        if (loginKey && error?.code === 'INVALID_CREDENTIALS') {
          const previous = loginFailures.get(loginKey);
          const now = Date.now();
          for (const [key, entry] of loginFailures) {
            if (entry.expiresAt <= now) loginFailures.delete(key);
          }
          loginFailures.set(loginKey, {
            count: previous && previous.expiresAt > now ? previous.count + 1 : 1,
            expiresAt: previous && previous.expiresAt > now ? previous.expiresAt : now + LOGIN_WINDOW_MS,
          });
        }
        throw error;
      }

      sendSuccess(res, result ?? { data: null }, origin);
    } catch (error) {
      sendError(res, error, origin);
    }
  };
};
