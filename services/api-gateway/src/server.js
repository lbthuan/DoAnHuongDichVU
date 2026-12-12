import { createApp } from './app.js';
import { config } from './config/index.js';
import { closeRedis } from './utils/redis.js';

const app = createApp();

const server = app.listen(config.port, config.host, () => {
  console.log(
    `[api-gateway] Listening on http://${config.host}:${config.port} (${config.env})`
  );
});

const shutdown = async (signal) => {
  console.log(`[api-gateway] Received ${signal}, shutting down...`);
  server.close(async () => {
    await closeRedis();
    process.exit(0);
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

