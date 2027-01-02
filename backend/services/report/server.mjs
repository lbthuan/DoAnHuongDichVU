/**
 * Report Service — cổng 5007 (đặc tả 2.8), chỉ đọc (SOA Read-Only + Redis Cache).
 * Tổng hợp dashboard, doanh thu, top sản phẩm và so sánh chi nhánh bằng cách gọi
 * HTTP nội bộ song song tới Order / Identity / Inventory / Catalog (timeout 2000ms).
 * Tự động fallback cache Redis / In-Memory kèm `stale: true` khi nguồn dữ liệu lỗi.
 */
import { config } from '../../src/config.mjs';
import { registerServiceRoutes } from '../../src/routes/index.mjs';
import { startService } from '../../src/runtime.mjs';

await startService({
  name: 'report',
  port: config.servicePorts.report,
  requiresDb: false,
  registerRoutes: (router) => registerServiceRoutes(router, 'report'),
});
