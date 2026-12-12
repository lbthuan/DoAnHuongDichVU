import { Router } from 'express';
import healthRoutes from './health.routes.js';
import { createAuthMiddleware } from '../middlewares/auth.middleware.js';
import { createServiceProxies } from '../services/proxy.service.js';
import { AppError } from '../utils/errors.js';

export const createRoutes = ({
  services,
  proxyTimeoutMs,
  jwtSecret,
  isBlacklisted,
} = {}) => {
  const router = Router();

  // Endpoint nội bộ chỉ cho phép giao tiếp trong Docker Network (Mục 3 Đặc tả API).
  router.use('/internal', (_req, _res, next) => {
    next(
      new AppError(
        403,
        'INTERNAL_ENDPOINT_FORBIDDEN',
        'Endpoint nội bộ không được phép truy cập qua API Gateway.'
      )
    );
  });

  router.use(healthRoutes);
  router.use(createAuthMiddleware({ jwtSecret, isBlacklisted }));

  for (const proxyMiddleware of createServiceProxies({ services, proxyTimeoutMs })) {
    router.use(proxyMiddleware);
  }

  return router;
};

export default createRoutes();
