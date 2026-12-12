import express from 'express';
import helmet from 'helmet';
import { createCorsMiddleware } from './middlewares/cors.middleware.js';
import { errorHandler, notFoundHandler } from './middlewares/error.middleware.js';
import { createRateLimitMiddleware } from './middlewares/rateLimit.middleware.js';
import { createTraceMiddleware } from './middlewares/trace.middleware.js';
import { createRoutes } from './routes/index.js';

export const createApp = (options = {}) => {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());

  app.use(createTraceMiddleware({ enableAccessLog: options.enableAccessLog }));
  app.use(createCorsMiddleware({ corsOrigin: options.corsOrigin }));
  app.use(createRateLimitMiddleware(options.rateLimit));

  // Không dùng express.json() trước http-proxy-middleware để giữ nguyên request body stream.
  app.use(
    createRoutes({
      services: options.services,
      proxyTimeoutMs: options.proxyTimeoutMs,
      jwtSecret: options.jwtSecret,
      isBlacklisted: options.isBlacklisted,
    })
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
};
