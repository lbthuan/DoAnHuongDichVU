/**
 * Catalog Service — cổng 5002 (đặc tả 2.3).
 * Dữ liệu sản phẩm; hiện mở endpoint cập nhật giá bán.
 */
import { config } from '../../src/config.mjs';
import { registerServiceRoutes } from '../../src/routes/index.mjs';
import { startService } from '../../src/runtime.mjs';

await startService({
  name: 'catalog',
  port: config.servicePorts.catalog,
  registerRoutes: (router) => registerServiceRoutes(router, 'catalog'),
});
