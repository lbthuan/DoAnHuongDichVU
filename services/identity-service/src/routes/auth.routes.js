import { Router } from 'express';
import { authController } from '../controllers/auth.controller.js';
import { requireAuth, requireRoles } from '../middlewares/authContext.middleware.js';

export const createAuthRoutes = (controller = authController) => {
  const router = Router();

  router.post('/login', controller.login);
  router.post('/logout', requireAuth, controller.logout);
  router.post('/refresh', controller.refresh);
  router.post('/heartbeat', requireRoles('Cashier'), controller.heartbeat);
  router.get('/me', requireAuth, controller.getMe);

  return router;
};

export default createAuthRoutes();
