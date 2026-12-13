/**
 * Order Service — cổng 5004 (đặc tả 2.5).
 * Danh sách, chi tiết và huỷ đơn hàng (kèm hoàn kho).
 */
import { config } from '../../src/config.mjs';
import { registerServiceRoutes } from '../../src/routes/index.mjs';
import { startService } from '../../src/runtime.mjs';

await startService({
  name: 'order',
  port: config.servicePorts.order,
  registerRoutes: (router) => registerServiceRoutes(router, 'order'),
});
