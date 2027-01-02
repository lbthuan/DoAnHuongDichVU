/**
 * Loyalty Service — cổng 5005 (đặc tả 2.6).
 * - Phục vụ 10 API REST /api/v1/loyalty/* và API nội bộ validate/use voucher.
 * - Lắng nghe sự kiện bất đồng bộ `order.completed` qua RabbitMQ để tự động cộng điểm & nâng hạng thẻ.
 */
import { ensureLoyaltyOnlySchema } from '../../sqlserver/pos-loyalty-migration.mjs';
import { config } from '../../src/config.mjs';
import { getPool } from '../../src/db/connection.mjs';
import { registerServiceRoutes } from '../../src/routes/index.mjs';
import { startService } from '../../src/runtime.mjs';
import { processOrderCompletedEvent } from '../../src/v1/loyalty.v1.service.mjs';
import { startLoyaltyOrderConsumer } from '../../src/v1/rabbitmq.mjs';
import { purgeExpiredIdempotencyKeys } from '../../src/v1/idempotency.mjs';

const IDEMPOTENCY_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

try {
  const pool = await getPool();
  await ensureLoyaltyOnlySchema(pool);
} catch (err) {
  console.warn('[loyalty] Chưa áp dụng được migration tự động:', err.message);
}

await startService({
  name: 'loyalty',
  port: config.servicePorts.loyalty,
  registerRoutes: (router) => registerServiceRoutes(router, 'loyalty'),
  onStart: async (db) => {
    await purgeExpiredIdempotencyKeys(db).catch(() => {});
    const cleanupTimer = setInterval(() => {
      purgeExpiredIdempotencyKeys(db).catch(() => {});
    }, IDEMPOTENCY_CLEANUP_INTERVAL_MS);
    cleanupTimer.unref?.();
    const stopConsumer = startLoyaltyOrderConsumer((event) => processOrderCompletedEvent(db, event));
    return () => {
      clearInterval(cleanupTimer);
      stopConsumer?.();
    };
  },
});
