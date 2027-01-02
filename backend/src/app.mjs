/**
 * Ứng dụng HTTP dùng chung cho mọi microservice: router + xác thực + envelope JSON.
 * Không framework ngoài — chỉ node:http. Mỗi service truyền nhóm route của mình
 * vào `registerRoutes`, nhờ vậy request/response giữ nguyên một khuôn.
 */
import { config } from './config.mjs';
import { getDatabase } from './db/connection.mjs';
import { createRouter } from './http/router.mjs';
import { corsHeaders, sendError, sendJson, sendSuccess, sendXml, soapFaultXml } from './http/respond.mjs';
import { authenticate, assertRequestPermission, isSystemAdmin } from './middleware/auth.mjs';
import { AppError, forbidden, unauthorized } from './utils/errors.mjs';

const startedAt = Date.now();
const loginFailures = new Map();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;

/** IP thật của client: gateway chuyển tiếp qua X-Forwarded-For. */
const clientAddress = (req) =>
  (req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() ||
  req.socket?.remoteAddress ||
  'unknown';

export const createApp = ({ name, registerRoutes, db }) => {
  const effectiveDb = db === undefined ? getDatabase() : db;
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

    const isSoaV1 =
      (req.url ?? '').startsWith('/api/v1/') ||
      (req.url ?? '') === '/api/v1' ||
      (req.url ?? '').startsWith('/internal/');
    let isSoap = false;

    try {
      let url;
      try {
        url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      } catch {
        throw new AppError(400, 'VALIDATION_ERROR', 'Đường dẫn không hợp lệ.');
      }
      const { pathname } = url;
      isSoap = pathname === '/soap' || pathname.startsWith('/soap/');
      const useV1Envelope =
        pathname.startsWith('/api/v1/') ||
        pathname === '/api/v1' ||
        pathname.startsWith('/internal/');

      // Health check cho API Gateway và monitoring (đặc tả: mỗi service có GET /health).
      if ((pathname === '/health' || pathname === '/api/health') && method === 'GET') {
        sendSuccess(
          res,
          {
            data: {
              status: 'ok',
              service: name,
              database: effectiveDb ? effectiveDb.databaseName || 'connected' : 'stateless-redis',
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

      let auth = null;
      if (route.internal) {
        if (req.headers['x-internal-key'] !== config.internalServiceKey) {
          throw unauthorized('Yêu cầu nội bộ không hợp lệ.');
        }
      } else if (!route.public) {
        auth = await authenticate(effectiveDb, req);
        if (route.roles && !isSystemAdmin(auth)) {
          const mappedRole =
            auth.role === 'ADMIN'
              ? 'ADMIN'
              : auth.role === 'MANAGER' || auth.staffRole === 'Quản lý'
                ? 'MANAGER'
                : 'CASHIER';
          if (!route.roles.includes(mappedRole)) {
            throw forbidden('Vai trò hiện tại không có quyền thực hiện thao tác này.');
          }
        }
        await assertRequestPermission(effectiveDb, auth, route);
      }

      const query = Object.fromEntries(url.searchParams.entries());
      const loginKey =
        pathname === '/api/auth/login' || pathname === '/api/v1/auth/login'
          ? clientAddress(req)
          : null;
      if (loginKey) {
        const attempt = loginFailures.get(loginKey);
        if (attempt && attempt.expiresAt > Date.now() && attempt.count >= LOGIN_MAX_FAILURES) {
          throw new AppError(429, 'LOGIN_RATE_LIMITED', 'Quá nhiều lần đăng nhập thất bại. Vui lòng thử lại sau 15 phút.');
        }
      }
      let result;
      try {
        result = await route.handler({ db: effectiveDb, req, url, query, params, auth });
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

      if (result && typeof result.xml === 'string') {
        sendXml(res, result.status ?? 200, result.xml, origin);
        return;
      }

      if (useV1Envelope) {
        const out = result ?? { data: null };
        sendJson(
          res,
          out.status ?? 200,
          {
            data: out.data ?? null,
            ...(out.meta ? { meta: out.meta } : {}),
            ...(out.stale !== undefined ? { stale: out.stale } : {}),
            error: null,
          },
          origin
        );
      } else {
        sendSuccess(res, result ?? { data: null }, origin);
      }
    } catch (error) {
      if (isSoap) {
        const isAppError = error instanceof AppError;
        if (!isAppError) console.error('[backend] Lỗi không mong muốn:', error);
        sendXml(
          res,
          isAppError ? error.status : 500,
          soapFaultXml(
            isAppError ? error.message : 'Máy chủ gặp lỗi không mong muốn.',
            isAppError && error.status < 500 ? 'soapenv:Client' : 'soapenv:Server'
          ),
          origin
        );
        return;
      }
      if (isSoaV1) {
        const isAppError = error instanceof AppError;
        if (!isAppError) console.error('[backend] Lỗi không mong muốn:', error);
        sendJson(
          res,
          isAppError ? error.status : 500,
          {
            data: null,
            error: {
              code: isAppError ? error.code : 'INTERNAL_ERROR',
              message: isAppError ? error.message : 'Máy chủ gặp lỗi không mong muốn.',
              ...(isAppError && error.fields ? { fields: error.fields } : {}),
            },
          },
          origin
        );
      } else {
        sendError(res, error, origin);
      }
    }
  };
};
