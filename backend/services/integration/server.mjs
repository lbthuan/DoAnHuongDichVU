/**
 * Integration Service — cổng 5006 (đặc tả mục 2.7 & 5.2).
 * - Phục vụ SOAP hoá đơn điện tử giả lập (`GET /soap/invoice?wsdl`, `POST /soap/invoice`)
 *   và API đối soát log (`GET /api/v1/integrations/invoices/logs`).
 * - Lắng nghe sự kiện bất đồng bộ `order.completed` từ RabbitMQ
 *   (queue `integration.order.completed`) để tự đóng gói XML InvoiceRequest,
 *   gửi SOAP kèm Retry Exponential Backoff và ghi log `invoice_sync_logs`.
 */
import { ensureInvoiceLogsSchema } from '../../sqlserver/invoice-logs-migration.mjs';
import { config } from '../../src/config.mjs';
import { getPool } from '../../src/db/connection.mjs';
import { registerServiceRoutes } from '../../src/routes/index.mjs';
import { startService } from '../../src/runtime.mjs';
import { processIntegrationOrderCompleted } from '../../src/v1/integration.v1.routes.mjs';
import { startIntegrationOrderConsumer } from '../../src/v1/rabbitmq.mjs';
import { purgeExpiredIdempotencyKeys } from '../../src/v1/idempotency.mjs';

const IDEMPOTENCY_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

try {
  const pool = await getPool();
  await ensureInvoiceLogsSchema(pool);
} catch (err) {
  console.warn('[integration] Chưa áp dụng được migration tự động:', err.message);
}

await startService({
  name: 'integration',
  port: config.servicePorts.integration,
  registerRoutes: (router) => registerServiceRoutes(router, 'integration'),
  onStart: async (db) => {
    await purgeExpiredIdempotencyKeys(db).catch(() => {});
    const cleanupTimer = setInterval(() => {
      purgeExpiredIdempotencyKeys(db).catch(() => {});
    }, IDEMPOTENCY_CLEANUP_INTERVAL_MS);
    cleanupTimer.unref?.();
    const stopConsumer = startIntegrationOrderConsumer((event) =>
      processIntegrationOrderCompleted(db, event)
    );
    return () => {
      clearInterval(cleanupTimer);
      stopConsumer?.();
    };
  },
});
