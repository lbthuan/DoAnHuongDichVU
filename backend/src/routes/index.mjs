import { registerAuthRoutes } from './auth.routes.mjs';
import { registerCatalogRoutes } from './catalog.routes.mjs';
import { registerDashboardRoutes } from './dashboard.routes.mjs';
import { registerInventoryRoutes } from './inventory.routes.mjs';
import { registerOrderRoutes } from './orders.routes.mjs';
import { registerStaffRoutes } from './staff.routes.mjs';
import { registerTransferRoutes } from './transfers.routes.mjs';
import { registerNotificationRoutes } from './notifications.routes.mjs';
import { registerPurchaseDraftRoutes } from './purchaseDrafts.routes.mjs';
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
 * Kiến trúc SOA: mỗi microservice chỉ đăng ký nhóm route của mình.
 *   identity     :5001  tài khoản, chi nhánh, nhân viên, thông báo, dọn dẹp
 *   catalog      :5002  sản phẩm (giá bán)
 *   inventory    :5003  tồn kho, phiếu nhập, nháp phiếu nhập, chuyển kho, huỷ hàng hết hạn
 *   order        :5004  đơn hàng
 *   loyalty      :5005  khách hàng thân thiết (chưa triển khai)
 *   integration  :5006  hoá đơn điện tử / SOAP (giả lập theo mẫu đặc tả)
 *   report       :5007  dashboard, doanh thu, top sản phẩm (chỉ đọc)
 * Cổng đọc từ src/config.mjs; API Gateway (gateway/server.mjs) định tuyến tới đây.
 */
export const SERVICE_ROUTE_GROUPS = {
  identity: [
    registerAuthRoutes,
    registerStaffRoutes,
    registerNotificationRoutes,
    registerAuthV1Routes,
    registerStoresV1Routes,
    registerStaffV1Routes,
    registerUsersV1Routes,
    registerNotificationsV1Routes,
  ],
  catalog: [registerCatalogRoutes, registerCatalogV1Routes, registerCategoriesV1Routes],
  inventory: [registerInventoryRoutes, registerTransferRoutes, registerPurchaseDraftRoutes, registerInventoryV1Routes],
  order: [registerOrderRoutes, registerOrderV1Routes],
  loyalty: [registerLoyaltyV1Routes],
  integration: [registerIntegrationV1Routes],
  report: [registerDashboardRoutes, registerReportsV1Routes],
};

/** Đăng ký route của đúng một service (dùng khi chạy tách tiến trình). */
export const registerServiceRoutes = (router, service) => {
  const group = SERVICE_ROUTE_GROUPS[service];
  if (!group) throw new Error(`Service không hợp lệ: ${service}`);
  for (const register of group) register(router);
};

/** Danh sách endpoint công bố ở GET /api của API Gateway. */
export const ENDPOINTS = [
  'POST   /api/auth/login',
  'GET    /api/auth/me',
  'POST   /api/auth/activity',
  'GET    /api/auth/profile',
  'PATCH  /api/auth/profile',
  'POST   /api/auth/change-password',
  'POST   /api/auth/forgot-password/code',
  'POST   /api/auth/forgot-password',
  'GET    /api/branches',
  'GET    /api/dashboard/overview',
  'GET    /api/dashboard/revenue-chart',
  'GET    /api/dashboard/top-products',
  'GET    /api/orders',
  'GET    /api/orders/:id',
  'PATCH  /api/orders/:id/cancel',
  'GET    /api/inventory',
  'GET    /api/inventory/expiry-lots',
  'POST   /api/inventory/expired-disposals',
  'GET    /api/inventory/expired-disposals',
  'GET    /api/inventory/expired-disposals/:id/evidence',
  'GET    /api/inventory/expired-disposal-drafts',
  'PUT    /api/inventory/expired-disposal-drafts/:id',
  'DELETE /api/inventory/expired-disposal-drafts/:id',
  'PATCH  /api/products/:sku/price',
  'PATCH  /api/products/:sku',
  'GET    /api/products/barcode/:barcode',
  'GET    /api/products/:sku/image',
  'POST   /api/purchase-receipts',
  'PATCH  /api/purchase-receipts/:id',
  'GET    /api/purchase-drafts',
  'PUT    /api/purchase-drafts/:id',
  'DELETE /api/purchase-drafts/:id',
  'GET    /api/stock-transfers',
  'POST   /api/stock-transfers',
  'PATCH  /api/stock-transfers/:id/receive',
  'PATCH  /api/stock-transfers/:id/report-shortage',
  'PATCH  /api/stock-transfers/:id/cancel',
  'GET    /api/staff',
  'POST   /api/staff',
  'PATCH  /api/staff/:id',
  'PATCH  /api/staff/:id/permissions',
  'PATCH  /api/staff/:id/lock',
  'PATCH  /api/staff/:id/unlock',
  'POST   /api/staff/:id/reset-password',
  'DELETE /api/staff/:id',
  'GET    /api/notifications',
  'PATCH  /api/notifications/:id/read',
  'PATCH  /api/notifications/read-all',
  'DELETE /api/notifications',
  'POST   /api/v1/auth/login',
  'POST   /api/v1/auth/logout',
  'POST   /api/v1/auth/refresh',
  'POST   /api/v1/auth/heartbeat',
  'GET    /api/v1/auth/me',
  'GET    /api/v1/users',
  'GET    /api/v1/users/:id',
  'POST   /api/v1/users',
  'PATCH  /api/v1/users/:id',
  'PUT    /api/v1/users/:id',
  'PATCH  /api/v1/users/:id/permissions',
  'POST   /api/v1/users/:id/lock',
  'POST   /api/v1/users/:id/unlock',
  'POST   /api/v1/users/:id/reset-password',
  'DELETE /api/v1/users/:id',
  'GET    /api/v1/stores',
  'GET    /api/v1/stores/:storeId',
  'GET    /api/v1/stores/:storeId/staff',
  'GET    /api/v1/stores/:storeId/staff/on-duty',
  'GET    /internal/stores',
  'GET    /internal/staff/on-duty/count',
  'GET    /internal/inventories/alerts/count',
  'GET    /api/v1/staff/on-duty',
  'POST   /api/v1/stores',
  'PUT    /api/v1/stores/:id',
  'DELETE /api/v1/stores/:id',
  'GET    /api/v1/categories',
  'GET    /api/v1/categories/:id',
  'POST   /api/v1/categories',
  'PUT    /api/v1/categories/:id',
  'DELETE /api/v1/categories/:id',
  'GET    /api/v1/products',
  'POST   /api/v1/products',
  'PATCH  /api/v1/products/:sku',
  'PATCH  /api/v1/products/:sku/status',
  'PATCH  /api/v1/products/:sku/price',
  'GET    /api/v1/products/:sku/image',
  'PUT    /api/v1/products/:productId',
  'DELETE /api/v1/products/:productId',
  'GET    /api/v1/products/barcode/:barcode',
  'GET    /api/v1/products/:productId',
  'GET    /api/v1/inventories',
  'GET    /api/v1/inventories/alerts',
  'GET    /api/v1/inventories/transfers',
  'POST   /api/v1/inventories/transfers',
  'POST   /api/v1/inventories/transfers/:id/approve',
  'POST   /api/v1/inventories/transfers/:id/reject',
  'GET    /api/v1/inventories/transfers/:id',
  'POST   /api/v1/inventories/transfers/:id/receive',
  'POST   /api/v1/inventories/transfers/:id/report-shortage',
  'POST   /api/v1/inventories/transfers/:id/cancel',
  'GET    /api/v1/inventories/expiry-lots',
  'GET    /api/v1/inventories/expired-disposals',
  'POST   /api/v1/inventories/expired-disposals',
  'GET    /api/v1/inventories/expired-disposals/:id/evidence',
  'GET    /api/v1/inventories/expired-disposal-drafts',
  'PUT    /api/v1/inventories/expired-disposal-drafts/:id',
  'DELETE /api/v1/inventories/expired-disposal-drafts/:id',
  'GET    /api/v1/inventories/imports',
  'GET    /api/v1/inventories/imports/:id',
  'POST   /api/v1/inventories/imports',
  'POST   /api/v1/inventories/imports/:id/confirm',
  'GET    /api/v1/inventories/purchase-drafts',
  'PUT    /api/v1/inventories/purchase-drafts/:id',
  'DELETE /api/v1/inventories/purchase-drafts/:id',
  'GET    /api/v1/inventories/audits',
  'GET    /api/v1/inventories/audits/:id',
  'POST   /api/v1/inventories/audits',
  'PATCH  /api/v1/inventories/audits/:id',
  'POST   /api/v1/inventories/audits/:id/close',
  'POST   /api/v1/inventories/audits/:id/cancel',
  'POST   /api/v1/orders/preview',
  'POST   /api/v1/orders',
  'GET    /api/v1/orders',
  'GET    /api/v1/orders/:orderId',
  'POST   /api/v1/orders/:orderId/cancel',
  'GET    /api/v1/orders/:orderId/receipt',
  'GET    /api/v1/loyalty/customers/lookup',
  'POST   /api/v1/loyalty/customers',
  'GET    /api/v1/loyalty/promotions',
  'POST   /api/v1/loyalty/promotions',
  'PUT    /api/v1/loyalty/promotions/:promotionId',
  'DELETE /api/v1/loyalty/promotions/:promotionId',
  'GET    /api/v1/loyalty/config',
  'PUT    /api/v1/loyalty/config',
  'POST   /api/v1/loyalty/vouchers/redeem',
  'GET    /api/v1/loyalty/customers/:customerId/points',
  'GET    /api/v1/loyalty/customers/:customerId/vouchers',
  'GET    /api/v1/reports/dashboard',
  'GET    /api/v1/reports/revenue',
  'GET    /api/v1/reports/top-products',
  'GET    /api/v1/reports/stores-comparison',
  'GET    /soap/invoice?wsdl',
  'POST   /soap/invoice',
  'GET    /api/v1/integrations/invoices/logs',
  'GET    /api/v1/integrations/invoices/logs/:id',
  'GET    /api/v1/notifications',
  'PATCH  /api/v1/notifications/:id/read',
  'PATCH  /api/v1/notifications/read-all',
  'DELETE /api/v1/notifications',
];
