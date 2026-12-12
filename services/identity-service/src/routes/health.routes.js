import { Router } from 'express';
import { healthController } from '../controllers/health.controller.js';

export const createHealthRoutes = (controller = healthController) => {
  const router = Router();
  router.get('/health', controller.getHealth);
  return router;
};

export default createHealthRoutes();
