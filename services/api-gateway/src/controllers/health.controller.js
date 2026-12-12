import { config } from '../config/index.js';
import { sendSuccess } from '../utils/response.js';

const startedAt = Date.now();

/**
 * GET /health — Kiểm tra sức khỏe API Gateway (FR-GW-05).
 */
export const getHealth = (_req, res) => {
  sendSuccess(res, {
    data: {
      service: config.serviceName,
      status: 'UP',
      port: config.port,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      timestamp: new Date().toISOString(),
    },
  });
};

