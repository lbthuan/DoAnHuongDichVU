import cors from 'cors';
import { config } from '../config/index.js';
import { AppError } from '../utils/errors.js';

const ALLOWED_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
const ALLOWED_HEADERS = [
  'Content-Type',
  'Authorization',
  'X-Client-Platform',
  'Idempotency-Key',
  'X-Trace-Id',
];
const EXPOSED_HEADERS = ['X-Trace-Id'];

/**
 * CORS chỉ áp dụng cho nền tảng web (NFR-11).
 * Mobile client gửi X-Client-Platform: mobile sẽ bỏ qua xử lý CORS.
 */
export const createCorsMiddleware = ({ corsOrigin = config.corsOrigin } = {}) => {
  const allowAll = !corsOrigin || corsOrigin === '*';
  const allowList = allowAll
    ? []
    : corsOrigin
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);

  const webCorsHandler = cors({
    origin: allowAll ? true : allowList,
    credentials: true,
    methods: ALLOWED_METHODS,
    allowedHeaders: ALLOWED_HEADERS,
    exposedHeaders: EXPOSED_HEADERS,
  });

  return (req, res, next) => {
    if (req.clientPlatform === 'mobile') {
      return next();
    }

    const requestOrigin = req.headers.origin;
    if (!allowAll && requestOrigin && !allowList.includes(requestOrigin)) {
      return next(
        new AppError(403, 'CORS_NOT_ALLOWED', 'Origin không được phép truy cập.')
      );
    }

    return webCorsHandler(req, res, next);
  };
};

export const corsMiddleware = createCorsMiddleware();

