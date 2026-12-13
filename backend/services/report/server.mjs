/**
 * Report Service — cổng 5007 (đặc tả 2.8), chỉ đọc.
 * Dashboard, biểu đồ doanh thu, top sản phẩm.
 */
import { config } from '../../src/config.mjs';
import { registerServiceRoutes } from '../../src/routes/index.mjs';
import { startService } from '../../src/runtime.mjs';

await startService({
  name: 'report',
  port: config.servicePorts.report,
  registerRoutes: (router) => registerServiceRoutes(router, 'report'),
});
