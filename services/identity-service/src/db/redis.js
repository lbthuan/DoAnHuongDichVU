import { createClient } from 'redis';
import { config } from '../config/index.js';

let redisClient = null;
let connectPromise = null;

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
      // Tránh unhandled error event khi Redis chưa bật lúc test độc lập.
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

export const checkRedisHealth = async () => {
  try {
    const client = await getRedisClient();
    if (!client?.isReady) return 'DOWN';
    const pong = await client.ping();
    return pong === 'PONG' ? 'UP' : 'DOWN';
  } catch {
    return 'DOWN';
  }
};

export const closeRedis = async () => {
  if (redisClient?.isOpen) {
    await redisClient.quit().catch(() => {});
  }
  redisClient = null;
};

