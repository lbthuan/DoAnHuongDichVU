import { readJsonBody } from '../http/respond.mjs';
import * as inventoryService from '../services/inventory.service.mjs';

/**
 * Catalog Service — dữ liệu sản phẩm. Hiện chỉ mở cập nhật giá bán
 * (nghiệp vụ giá nằm chung module inventory với tồn kho).
 */
export const registerCatalogRoutes = (router) => {
  // Chỉ Quản lý được Admin cấp quyền hoặc Admin mới xem/chỉnh giá bán.
  router.patch(
    '/api/products/:sku/price',
    async ({ db, auth, params, req }) =>
      inventoryService.setPrice(db, auth, params.sku, await readJsonBody(req)),
    { permission: 'pricing' }
  );
};
