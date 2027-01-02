/**
 * Integration Service — cổng 5006 (đặc tả 2.7).
 * Phục vụ SOAP /soap/invoice (WSDL + đồng bộ hoá đơn điện tử giả lập) và log
 * đối soát /api/v1/integrations/invoices/logs; ghi log vào bảng invoice_sync_logs.
 */
import { config } from '../../src/config.mjs';
import { registerServiceRoutes } from '../../src/routes/index.mjs';
import { startService } from '../../src/runtime.mjs';

await startService({
  name: 'integration',
  port: config.servicePorts.integration,
  registerRoutes: (router) => registerServiceRoutes(router, 'integration'),
});
