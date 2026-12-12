import { Router } from 'express';
import { storeController } from '../controllers/store.controller.js';
import { assertBranchAccess, requireRoles } from '../middlewares/authContext.middleware.js';

export const createStoreRoutes = (controller = storeController) => {
  const router = Router();

  router.get('/', requireRoles('Admin', 'Manager', 'Customer'), controller.list);
  router.get(
    '/:storeId',
    requireRoles('Admin', 'Manager'),
    assertBranchAccess('storeId'),
    controller.getById
  );
  router.post('/', requireRoles('Admin'), controller.create);
  router.put('/:storeId', requireRoles('Admin'), controller.update);
  router.delete('/:storeId', requireRoles('Admin'), controller.remove);

  router.get(
    '/:storeId/staff',
    requireRoles('Admin', 'Manager'),
    assertBranchAccess('storeId'),
    controller.listStaff
  );
  router.get(
    '/:storeId/staff/on-duty',
    requireRoles('Admin', 'Manager'),
    assertBranchAccess('storeId'),
    controller.listOnDutyStaff
  );

  return router;
};

export default createStoreRoutes();
