import rateLimit from 'express-rate-limit';
import { config } from '../config/index.js';
import { AppError } from '../utils/errors.js';
import { sendError } from '../utils/response.js';

/**
 * Giới hạn tần suất truy cập tách biệt theo nền tảng X-Client-Platform (web | mobile)
 * theo FR-GW-04 và NFR-11.
 */
export const createRateLimitMiddleware = ({
  windowMs = config.rateLimit.windowMs,
  maxWeb = config.rateLimit.maxWeb,
  maxMobile = config.rateLimit.maxMobile,
} = {}) =>
  rateLimit({
    windowMs,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.path === '/health',
    keyGenerator: (req) => `${req.ip || 'unknown'}:${req.clientPlatform || 'web'}`,
    limit: (req) => (req.clientPlatform === 'mobile' ? maxMobile : maxWeb),
    handler: (_req, res) => {
      sendError(
        res,
        new AppError(429, 'TOO_MANY_REQUESTS', 'Quá nhiều yêu cầu. Vui lòng thử lại sau.')
      );
    },
  });

export const rateLimitMiddleware = createRateLimitMiddleware();
