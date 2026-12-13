/**
 * Loyalty Service — cổng 5005 (đặc tả 2.6).
 * Chưa triển khai nghiệp vụ khách hàng thân thiết; service mở sẵn cổng và
 * GET /health để gateway báo trạng thái. Endpoint /api/v1/loyalty/* trả 501.
 */
import { config } from '../../src/config.mjs';
import { registerServiceRoutes } from '../../src/routes/index.mjs';
import { startService } from '../../src/runtime.mjs';

await startService({
  name: 'loyalty',
  port: config.servicePorts.loyalty,
  registerRoutes: (router) => registerServiceRoutes(router, 'loyalty'),
});
