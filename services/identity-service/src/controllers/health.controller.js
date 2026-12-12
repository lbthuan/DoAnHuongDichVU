import { healthService } from '../services/health.service.js';
import { sendSuccess } from '../utils/response.js';

export const createHealthController = (healthSvc = healthService) => ({
  async getHealth(_req, res, next) {
    try {
      const data = await healthSvc.getStatus();
      sendSuccess(res, { data });
    } catch (error) {
      next(error);
    }
  },
});

export const healthController = createHealthController();
