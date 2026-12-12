import { userService } from '../services/user.service.js';
import { sendSuccess } from '../utils/response.js';

export const createUserController = (userSvc = userService) => ({
  async list(req, res, next) {
    try {
      const result = await userSvc.listUsers(req.query);
      sendSuccess(res, result);
    } catch (error) {
      next(error);
    }
  },

  async getById(req, res, next) {
    try {
      const data = await userSvc.getUserById(req.params.userId);
      sendSuccess(res, { data });
    } catch (error) {
      next(error);
    }
  },

  async create(req, res, next) {
    try {
      const data = await userSvc.createUser(req.body);
      sendSuccess(res, { data, statusCode: 201 });
    } catch (error) {
      next(error);
    }
  },

  async update(req, res, next) {
    try {
      const data = await userSvc.updateUser(req.params.userId, req.body);
      sendSuccess(res, { data });
    } catch (error) {
      next(error);
    }
  },

  async remove(req, res, next) {
    try {
      const data = await userSvc.deleteUser(req.params.userId, req.auth?.userId);
      sendSuccess(res, { data });
    } catch (error) {
      next(error);
    }
  },
});

export const userController = createUserController();
