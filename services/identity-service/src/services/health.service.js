import { config } from '../config/index.js';
import { checkDatabaseHealth } from '../db/connection.js';
import { checkRedisHealth } from '../db/redis.js';

const startedAt = Date.now();

export const healthService = {
  async getStatus() {
    const [database, redis] = await Promise.all([
      checkDatabaseHealth(),
      checkRedisHealth(),
    ]);

    return {
      service: config.serviceName,
      status: 'UP',
      port: config.port,
      dependencies: {
        database: {
          name: config.sql.database,
          status: database,
        },
        redis: {
          status: redis,
        },
      },
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      timestamp: new Date().toISOString(),
    };
  },
};

