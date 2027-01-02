/**
 * Order Service v1 Routes (Port 5004 — Đặc tả mục 2.5):
 *   1. POST /api/v1/orders/preview
 *   2. POST /api/v1/orders
 *   3. GET  /api/v1/orders
 *   4. GET  /api/v1/orders/:orderId
 *   5. POST /api/v1/orders/:orderId/cancel
 *   6. GET  /api/v1/orders/:orderId/receipt
 *   +  GET  /internal/orders/summary (internal — Report Service)
 */
import { readJsonBody } from '../http/respond.mjs';
import { requireIdempotencyKey } from './idempotency.mjs';
import * as ordersV1Service from './orders.v1.service.mjs';

const ORDERS_PERM = { permission: 'orders' };

export const registerOrderV1Routes = (router) => {
  router.post(
    '/api/v1/orders/preview',
    async ({ req }) => ordersV1Service.previewOrder(req, await readJsonBody(req)),
    ORDERS_PERM
  );

  router.post(
    '/api/v1/orders',
    async ({ db, req, auth, query }) =>
      ordersV1Service.createOrder(
        db,
        req,
        auth,
        requireIdempotencyKey(req),
        await readJsonBody(req),
        query
      ),
    ORDERS_PERM
  );

  router.get(
    '/api/v1/orders',
    ({ db, req, auth, query }) => ordersV1Service.listOrdersV1(db, req, auth, query),
    ORDERS_PERM
  );

  router.get(
    '/api/v1/orders/:orderId',
    ({ db, auth, params }) => ordersV1Service.getOrderDetailV1(db, auth, params.orderId),
    ORDERS_PERM
  );

  router.post(
    '/api/v1/orders/:orderId/cancel',
    async ({ db, req, auth, params }) =>
      ordersV1Service.cancelOrderV1(
        db,
        req,
        auth,
        params.orderId,
        requireIdempotencyKey(req),
        await readJsonBody(req)
      ),
    ORDERS_PERM
  );

  router.get(
    '/api/v1/orders/:orderId/receipt',
    ({ db, auth, params, req }) =>
      ordersV1Service.getOrderReceiptV1(db, auth, params.orderId, req),
    ORDERS_PERM
  );

  router.get(
    '/internal/orders/summary',
    ({ db, query }) => ordersV1Service.getOrdersSummaryInternal(db, query),
    { internal: true }
  );

  router.get(
    '/internal/orders/store-usage',
    async ({ db, query }) => {
      const storeId = typeof query.storeId === 'string' ? query.storeId.trim() : '';
      if (!storeId) return { data: { count: 0 } };
      const row = await db.get('SELECT COUNT(*) AS total FROM orders WHERE branch_id = ?', storeId);
      return { data: { count: Number(row?.total ?? 0) } };
    },
    { internal: true }
  );

  router.get(
    '/internal/orders/product-usage',
    async ({ db, query }) => {
      const sku = typeof query.sku === 'string' ? query.sku.trim() : '';
      if (!sku) return { data: { count: 0 } };
      const row = await db.get('SELECT COUNT(*) AS total FROM order_items WHERE sku = ?', sku);
      return { data: { count: Number(row?.total ?? 0) } };
    },
    { internal: true }
  );
};
