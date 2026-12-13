/**
 * Integration Service — cổng 5006 (đặc tả 2.7).
 * Chưa triển khai hoá đơn điện tử / SOAP; service mở sẵn cổng và GET /health
 * để gateway báo trạng thái. Endpoint /api/v1/integrations/* và /soap/invoice trả 501.
 */
import { config } from '../../src/config.mjs';
import { registerServiceRoutes } from '../../src/routes/index.mjs';
import { startService } from '../../src/runtime.mjs';

await startService({
  name: 'integration',
  port: config.servicePorts.integration,
  registerRoutes: (router) => registerServiceRoutes(router, 'integration'),
});
