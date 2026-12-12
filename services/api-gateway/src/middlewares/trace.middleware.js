import crypto from 'node:crypto';
import { config } from '../config/index.js';

/**
 * Gắn X-Trace-Id (UUID) và chuẩn hóa X-Client-Platform (web | mobile),
 * đồng thời ghi log truy cập kèm Trace ID theo NFR-10, NFR-11.
 */
export const createTraceMiddleware = ({ enableAccessLog = config.enableAccessLog } = {}) =>
  (req, res, next) => {
    const incomingTrace = req.headers['x-trace-id'];
    const traceId =
      typeof incomingTrace === 'string' && incomingTrace.trim() !== ''
        ? incomingTrace.trim()
        : crypto.randomUUID();

    const rawPlatform = String(req.headers['x-client-platform'] || 'web')
      .trim()
      .toLowerCase();
    const clientPlatform = rawPlatform === 'mobile' ? 'mobile' : 'web';

    req.traceId = traceId;
    req.clientPlatform = clientPlatform;
    req.headers['x-trace-id'] = traceId;
    req.headers['x-client-platform'] = clientPlatform;
    res.setHeader('X-Trace-Id', traceId);

    if (enableAccessLog) {
      const startedAt = Date.now();
      res.on('finish', () => {
        const durationMs = Date.now() - startedAt;
        const line = `[api-gateway] [traceId=${traceId}] [platform=${clientPlatform}] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${durationMs}ms)`;
        if (res.statusCode >= 500) {
          console.error(line);
        } else {
          console.log(line);
        }
      });
    }

    next();
  };

export const traceMiddleware = createTraceMiddleware();
