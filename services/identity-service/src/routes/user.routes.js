import { Router } from 'express';
import { userController } from '../controllers/user.controller.js';
import { requireRoles } from '../middlewares/authContext.middleware.js';

export const createUserRoutes = (controller = userController) => {
  const router = Router();

  router.use(requireRoles('Admin'));

  router.get('/', controller.list);
  router.get('/:userId', controller.getById);
  router.post('/', controller.create);
  router.put('/:userId', controller.update);
  router.delete('/:userId', controller.remove);

  return router;
};

export default createUserRoutes();
