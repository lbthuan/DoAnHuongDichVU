/**
 * Inventory Service — cổng 5003 (đặc tả 2.4).
 * Tồn kho, lô hết hạn, phiếu nhập (nhập/sửa), nháp phiếu nhập, chuyển kho.
 */
import { config } from '../../src/config.mjs';
import { registerServiceRoutes } from '../../src/routes/index.mjs';
import { startService } from '../../src/runtime.mjs';
import { scanExpiringInventory } from '../../src/services/expiryNotifications.service.mjs';

await startService({
  name: 'inventory',
  port: config.servicePorts.inventory,
  registerRoutes: (router) => registerServiceRoutes(router, 'inventory'),
  // Quét hàng sắp hết hạn mỗi 24 giờ (thông báo cảnh báo cho quản lý chi nhánh).
  onStart: (db) => {
    const run = async () => {
      try {
        const result = await scanExpiringInventory(db);
        if (result.recipientNotifications > 0) {
          console.log(
            `   ↳ cảnh báo hạn dùng: ${result.recipientNotifications} thông báo cho ${result.checkedLines} lô hàng`
          );
        }
      } catch (error) {
        console.error('[inventory] Không quét được hàng sắp hết hạn:', error.message);
      }
    };
    const initialTimer = setTimeout(() => void run(), 3000);
    initialTimer.unref();
    const timer = setInterval(() => void run(), 24 * 60 * 60 * 1000);
    timer.unref();
    return () => {
      clearTimeout(initialTimer);
      clearInterval(timer);
    };
  },
});
