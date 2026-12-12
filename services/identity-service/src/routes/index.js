import { Router } from 'express';
import { createAuthController } from '../controllers/auth.controller.js';
import { createHealthController } from '../controllers/health.controller.js';
import { createStoreController } from '../controllers/store.controller.js';
import { createUserController } from '../controllers/user.controller.js';
import { requireAuth } from '../middlewares/authContext.middleware.js';
import { createAuthRoutes } from './auth.routes.js';
import { createHealthRoutes } from './health.routes.js';
import { createInternalRoutes } from './internal.routes.js';
import { createStoreRoutes } from './store.routes.js';
import { createUserRoutes } from './user.routes.js';

export const createRoutes = ({
  authSvc,
  userSvc,
  storeSvc,
  healthSvc,
} = {}) => {
  const authCtrl = authSvc ? createAuthController(authSvc) : undefined;
  const userCtrl = userSvc ? createUserController(userSvc) : undefined;
  const storeCtrl = storeSvc ? createStoreController(storeSvc) : undefined;
  const healthCtrl = healthSvc ? createHealthController(healthSvc) : undefined;

  const router = Router();

  router.use(createHealthRoutes(healthCtrl));
  router.get('/auth/me', requireAuth, (authCtrl ?? createAuthController()).getMe);
  router.use('/api/v1/auth', createAuthRoutes(authCtrl));
  router.use('/api/v1/users', createUserRoutes(userCtrl));
  router.use('/api/v1/stores', createStoreRoutes(storeCtrl));
  router.use('/internal', createInternalRoutes(storeCtrl));

  return router;
};

export default createRoutes();
