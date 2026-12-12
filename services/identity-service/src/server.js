import { createApp } from './app.js';
import { config } from './config/index.js';
import { closeDatabase } from './db/connection.js';
import { initDatabase } from './db/init.js';
import { closeRedis } from './db/redis.js';

const start = async () => {
  if (config.autoInitDb) {
    try {
      await initDatabase();
      console.log(`[identity-service] Đã kiểm tra/khởi tạo CSDL ${config.sql.database}.`);
    } catch (error) {
      console.warn(
        `[identity-service] Chưa thể auto-init SQL Server (${error.message}). Service vẫn khởi động.`
      );
    }
  }

  const app = createApp();
  const server = app.listen(config.port, config.host, () => {
    console.log(
      `[identity-service] Listening on http://${config.host}:${config.port} (${config.env})`
    );
  });

  const shutdown = async (signal) => {
    console.log(`[identity-service] Received ${signal}, shutting down...`);
    server.close(async () => {
      await Promise.all([closeDatabase(), closeRedis()]);
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
};

start();
