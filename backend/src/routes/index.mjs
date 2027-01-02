import { createRouter } from '../http/router.mjs';
import { registerAuthV1Routes } from '../v1/auth.v1.routes.mjs';
import { registerCatalogV1Routes } from '../v1/catalog.v1.routes.mjs';
import { registerCategoriesV1Routes } from '../v1/categories.v1.routes.mjs';
import { registerInventoryV1Routes } from '../v1/inventory.v1.routes.mjs';
import { registerOrderV1Routes } from '../v1/orders.v1.routes.mjs';
import { registerLoyaltyV1Routes } from '../v1/loyalty.v1.routes.mjs';
import { registerStoresV1Routes } from '../v1/stores.v1.routes.mjs';
import { registerStaffV1Routes } from '../v1/staff.v1.routes.mjs';
import { registerUsersV1Routes } from '../v1/users.v1.routes.mjs';
import { registerReportsV1Routes } from '../v1/reports.v1.routes.mjs';
import { registerIntegrationV1Routes } from '../v1/integration.v1.routes.mjs';
import { registerNotificationsV1Routes } from '../v1/notifications.v1.routes.mjs';

/**
 * Kiến trúc SOA: mỗi microservice chỉ đăng ký nhóm route v1 của mình.
 *   identity     :5001  tài khoản, chi nhánh, nhân viên, thông báo
 *   catalog      :5002  sản phẩm, danh mục
 *   inventory    :5003  tồn kho, phiếu nhập, nháp phiếu nhập, chuyển kho, huỷ hàng hết hạn, kiểm kê
 *   order        :5004  đơn hàng
 *   loyalty      :5005  khách hàng thân thiết, khuyến mãi, voucher
 *   integration  :5006  hoá đơn điện tử / SOAP và log đối soát
 *   report       :5007  dashboard, doanh thu, top sản phẩm, so sánh chi nhánh (chỉ đọc)
 * Cổng đọc từ src/config.mjs; API Gateway (gateway/server.mjs) định tuyến tới đây.
 */
export const SERVICE_ROUTE_GROUPS = {
  identity: [
    registerAuthV1Routes,
    registerStoresV1Routes,
    registerStaffV1Routes,
    registerUsersV1Routes,
    registerNotificationsV1Routes,
  ],
  catalog: [registerCatalogV1Routes, registerCategoriesV1Routes],
  inventory: [registerInventoryV1Routes],
  order: [registerOrderV1Routes],
  loyalty: [registerLoyaltyV1Routes],
  integration: [registerIntegrationV1Routes],
  report: [registerReportsV1Routes],
};

/** Đăng ký route của đúng một service (dùng khi chạy tách tiến trình). */
export const registerServiceRoutes = (router, service) => {
  const group = SERVICE_ROUTE_GROUPS[service];
  if (!group) throw new Error(`Service không hợp lệ: ${service}`);
  for (const register of group) register(router);
};

/** Gom toàn bộ endpoint công khai (/api/v1/... và /soap/...) trực tiếp từ các file route v1. */
const collectEndpoints = () => {
  const router = createRouter();
  for (const group of Object.values(SERVICE_ROUTE_GROUPS)) {
    for (const register of group) register(router);
  }
  return router
    .list()
    .map((entry) => {
      const [method, path] = entry.split(' ');
      return { method, path };
    })
    .filter(({ path }) => path.startsWith('/api/v1/') || path.startsWith('/soap/'))
    .map(({ method, path }) => `${method.padEnd(6)} ${path}`);
};

/** Danh sách endpoint công bố ở GET /api của API Gateway (lấy trực tiếp từ router). */
export const ENDPOINTS = collectEndpoints();
