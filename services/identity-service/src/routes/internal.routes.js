import { Router } from 'express';
import { storeController } from '../controllers/store.controller.js';

/**
 * Endpoint nội bộ (Read-Only) dùng trong Docker network cho Report Service.
 * Gateway đã chặn /internal/* từ bên ngoài.
 */
export const createInternalRoutes = (controller = storeController) => {
  const router = Router();

  router.get('/stores', controller.listInternalStores);
  router.get('/stores/:storeId/on-duty', controller.getInternalOnDutySummary);

  return router;
};

export default createInternalRoutes();

