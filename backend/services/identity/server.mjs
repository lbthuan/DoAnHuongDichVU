/**
 * Identity Service — cổng 5001 (đặc tả 2.2).
 * Đăng nhập, hồ sơ, chi nhánh, nhân viên + phân quyền và thông báo.
 */
import { config } from '../../src/config.mjs';
import { registerServiceRoutes } from '../../src/routes/index.mjs';
import { startService } from '../../src/runtime.mjs';
import { purgeExpiredNotifications } from '../../src/services/notificationRetention.service.mjs';

await startService({
  name: 'identity',
  port: config.servicePorts.identity,
  registerRoutes: (router) => registerServiceRoutes(router, 'identity'),
  // Mỗi giờ xoá thông báo đã đọc quá hạn lưu (30/30/90/180 ngày theo loại).
  onStart: (db) => {
    const run = async () => {
      try {
        const { removed } = await purgeExpiredNotifications(db);
        if (removed > 0) {
          console.log(`   ↳ dọn dẹp thông báo: xoá ${removed} thông báo đã đọc quá hạn lưu`);
        }
      } catch (error) {
        console.error('[identity] Không dọn dẹp được thông báo:', error.message);
      }
    };
    void run();
    const timer = setInterval(() => void run(), 60 * 60 * 1000);
    timer.unref();
    return () => clearInterval(timer);
  },
});
