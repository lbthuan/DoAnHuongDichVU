/**
 * Khung chạy chung cho một microservice: kiểm tra CSDL, dựng app HTTP,
 * mở cổng nội bộ 127.0.0.1, chạy tác vụ nền và tắt êm.
 * API Gateway là điểm vào duy nhất; service không mở ra ngoài.
 */
import http from 'node:http';
import { config } from './config.mjs';
import { createApp } from './app.mjs';
import { closeDatabase, getDatabase, getPool } from './db/connection.mjs';

export const startService = async ({ name, port, registerRoutes, onStart, requiresDb = true }) => {
  let stopBackground = null;
  let db = null;

  if (requiresDb) {
    try {
      await getPool();
    } catch (error) {
      console.error('');
      console.error(`  [${name}] Không kết nối được CSDL: ${config.databaseLabel}`);
      console.error(`  ${error.message}`);
      console.error('  Kiểm tra SQL_SERVER / SQL_DATABASE / SQL_USER / SQL_PASSWORD trong backend/.env');
      console.error('  rồi chạy lại. Tạo schema + dữ liệu: npm run db:init:soa (hoặc npm run db:init)');
      console.error('');
      process.exit(1);
    }
    db = getDatabase();
  }

  const app = createApp({ name, registerRoutes, db });

  const server = http.createServer((req, res) => {
    const startedAt = Date.now();
    res.on('finish', () => {
      console.log(`[${name}] ${req.method} ${req.url} → ${res.statusCode} (${Date.now() - startedAt}ms)`);
    });
    app(req, res);
  });

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`\n  [${name}] Cổng ${port} đang bị tiến trình khác giữ.`);
      console.error(`  Tắt tiến trình đó hoặc đổi ${name.toUpperCase()}_PORT trong backend/.env rồi chạy lại.\n`);
    } else {
      console.error(`[${name}] Lỗi server:`, error);
    }
    process.exit(1);
  });

  const bindHost = config.serviceHost || '127.0.0.1';
  server.listen(port, bindHost, async () => {
    console.log(`  [${name}] http://${bindHost}:${port}  · health: GET /health`);
    if (!onStart) return;
    try {
      stopBackground = await onStart(db);
    } catch (error) {
      console.error(`[${name}] Không chạy được tác vụ nền:`, error.message);
    }
  });

  const shutdown = (signal) => {
    console.log(`\n  [${name}] Nhận ${signal}, đang dừng...`);
    if (typeof stopBackground === 'function') stopBackground();
    const forceExit = setTimeout(() => process.exit(1), 5000);
    forceExit.unref();
    server.close(() => {
      closeDatabase()
        .catch(() => {})
        .finally(() => process.exit(0));
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
};
