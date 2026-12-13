import { readJsonBody } from '../http/respond.mjs';
import * as inventoryService from '../services/inventory.service.mjs';

const MAX_PRODUCT_UPDATE_BODY_BYTES = 15 * 1024 * 1024;

/**
 * Catalog Service — dữ liệu sản phẩm. Hiện chỉ mở cập nhật giá bán
 * (nghiệp vụ giá nằm chung module inventory với tồn kho).
 */
export const registerCatalogRoutes = (router) => {
  router.get(
    '/api/products/barcode/:barcode',
    ({ db, auth, params }) => inventoryService.findByBarcode(db, auth, params.barcode),
    { permission: null }
  );
  router.get(
    '/api/products/:sku/image',
    ({ db, auth, params }) => inventoryService.getProductImage(db, auth, params.sku),
    { permission: null }
  );

  router.patch(
    '/api/products/:sku',
    async ({ db, auth, params, req }) =>
      inventoryService.editProduct(
        db,
        auth,
        params.sku,
        await readJsonBody(req, MAX_PRODUCT_UPDATE_BODY_BYTES)
      ),
    { permission: 'products' }
  );

  // Chỉ Quản lý được Admin cấp quyền hoặc Admin mới xem/chỉnh giá bán.
  router.patch(
    '/api/products/:sku/price',
    async ({ db, auth, params, req }) =>
      inventoryService.setPrice(db, auth, params.sku, await readJsonBody(req)),
    { permission: 'pricing' }
  );
};
