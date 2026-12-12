import { authService } from '../services/auth.service.js';
import { sendSuccess } from '../utils/response.js';
import { decodeBearerToken } from '../utils/token.js';

export const createAuthController = (authSvc = authService) => ({
  async login(req, res, next) {
    try {
      const data = await authSvc.login({
        ...req.body,
        clientPlatform: req.clientPlatform,
      });
      sendSuccess(res, { data });
    } catch (error) {
      next(error);
    }
  },

  async logout(req, res, next) {
    try {
      const data = await authSvc.logout({
        userId: req.auth?.userId,
        sessionId: req.body?.sessionId,
        refreshToken: req.body?.refreshToken,
        bearerPayload: decodeBearerToken(req.headers.authorization),
      });
      sendSuccess(res, { data });
    } catch (error) {
      next(error);
    }
  },

  async refresh(req, res, next) {
    try {
      const data = await authSvc.refresh(req.body || {});
      sendSuccess(res, { data });
    } catch (error) {
      next(error);
    }
  },

  async heartbeat(req, res, next) {
    try {
      const data = await authSvc.heartbeat({
        userId: req.auth?.userId,
        sessionId: req.body?.sessionId,
        bearerPayload: decodeBearerToken(req.headers.authorization),
      });
      sendSuccess(res, { data });
    } catch (error) {
      next(error);
    }
  },

  async getMe(req, res, next) {
    try {
      const data = await authSvc.getMe(req.auth?.userId);
      sendSuccess(res, { data });
    } catch (error) {
      next(error);
    }
  },
});

export const authController = createAuthController();
