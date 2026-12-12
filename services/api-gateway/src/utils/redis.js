import { createClient } from 'redis';
import { config } from '../config/index.js';

let redisClient = null;
let connectPromise = null;

/**
 * Kết nối Redis lazy phục vụ kiểm tra token blacklist (FR-ID-02).
 */
export const getRedisClient = async () => {
  if (!config.redisUrl) return null;

  if (!redisClient) {
    redisClient = createClient({
      url: config.redisUrl,
      socket: {
        connectTimeout: 1500,
        reconnectStrategy: false,
      },
    });
    redisClient.on('error', () => {
      // Tránh unhandled error event khi Redis chưa sẵn sàng ở môi trường dev.
    });
  }

  if (redisClient.isReady) {
    return redisClient;
  }

  if (!connectPromise) {
    connectPromise = redisClient
      .connect()
      .then(() => redisClient)
      .catch(() => null)
      .finally(() => {
        connectPromise = null;
      });
  }

  return connectPromise;
};

export const isTokenBlacklisted = async (tokenKey) => {
  if (!tokenKey) return false;
  try {
    const client = await getRedisClient();
    if (!client?.isReady) return false;
    const exists = await client.get(`bl:${tokenKey}`);
    return Boolean(exists);
  } catch {
    return false;
  }
};

export const closeRedis = async () => {
  if (redisClient?.isOpen) {
    await redisClient.quit().catch(() => {});
  }
  redisClient = null;
};

