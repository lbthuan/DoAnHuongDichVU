/**
 * Order Service — cổng 5004 (đặc tả 2.5).
 * - Giữ nguyên API /api/orders/* phục vụ Mobile App.
 * - Phục vụ /api/v1/orders/* cho Web POS (preview, checkout có Idempotency-Key,
 *   trừ/hoàn kho qua API nội bộ Inventory, phát sự kiện order.completed qua RabbitMQ, xuất hóa đơn in).
 * - Cron job nền dọn dẹp bảng idempotency_keys quá hạn TTL 24 giờ.
 */
import { config } from '../../src/config.mjs';
import { registerServiceRoutes } from '../../src/routes/index.mjs';
import { startService } from '../../src/runtime.mjs';
import { purgeExpiredIdempotencyKeys } from '../../src/v1/idempotency.mjs';

const IDEMPOTENCY_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

await startService({
  name: 'order',
  port: config.servicePorts.order,
  registerRoutes: (router) => registerServiceRoutes(router, 'order'),
  onStart: async (db) => {
    await purgeExpiredIdempotencyKeys(db).catch(() => {});
    const timer = setInterval(() => {
      purgeExpiredIdempotencyKeys(db).catch(() => {});
    }, IDEMPOTENCY_CLEANUP_INTERVAL_MS);
    timer.unref?.();
    return () => clearInterval(timer);
  },
});
