/**
 * Identity Service — cổng 5001 (đặc tả 2.2).
 * Đăng nhập, hồ sơ, chi nhánh, nhân viên + phân quyền, thông báo và phiếu dọn dẹp thông báo.
 */
import { config } from '../../src/config.mjs';
import { registerServiceRoutes } from '../../src/routes/index.mjs';
import { startService } from '../../src/runtime.mjs';
import { runCleanupCycle } from '../../src/services/cleanup.service.mjs';

await startService({
  name: 'identity',
  port: config.servicePorts.identity,
  registerRoutes: (router) => registerServiceRoutes(router, 'identity'),
  // Quét mỗi giờ: phiếu dọn dẹp quá hạn tự xoá, phiếu mới tối đa 1 tuần/lần.
  onStart: (db) => {
    const run = async () => {
      try {
        const result = await runCleanupCycle(db);
        if (result.removedNotifications > 0 || result.createdRequests > 0) {
          console.log(
            `   ↳ dọn dẹp thông báo: xoá ${result.removedNotifications} thông báo cũ, ` +
              `tạo ${result.createdRequests} phiếu dọn dẹp`
          );
        }
      } catch (error) {
        console.error('[identity] Không chạy được dọn dẹp thông báo:', error.message);
      }
    };
    void run();
    const timer = setInterval(() => void run(), 60 * 60 * 1000);
    timer.unref();
    return () => clearInterval(timer);
  },
});
