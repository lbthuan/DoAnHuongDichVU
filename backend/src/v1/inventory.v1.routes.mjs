/**
 * Inventory Service v1 + Internal Routes phục vụ luồng bán hàng POS:
 *   - GET  /api/v1/inventories             (xem tồn kho chi nhánh tại quầy POS)
 *   - POST /internal/inventories/deduct    (FR-IV-06a, BR-IV-01: trừ kho đồng bộ chống âm, Idempotency-Key)
 *   - POST /internal/inventories/restock   (FR-IV-06b, UC-05b: hoàn kho đồng bộ khi hủy đơn, Idempotency-Key)
 *
 * Tuyệt đối không sửa các route /api/inventory/* của Mobile App.
 */
import { withTransaction } from '../db/connection.mjs';
import { readJsonBody } from '../http/respond.mjs';
import { isSystemAdmin } from '../middleware/auth.mjs';
import { AppError, badRequest, forbidden } from '../utils/errors.mjs';
import { executeIdempotent, requireIdempotencyKey } from './idempotency.mjs';

const asText = (v) => (typeof v === 'string' ? v.trim() : '');
const clampPage = (v) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 1 ? n : 1;
};
const clampSize = (v, fallback = 50) => {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, 100);
};

export const registerInventoryV1Routes = (router) => {
  // 1. GET /api/v1/inventories (FR-IV-01)
  router.get(
    '/api/v1/inventories',
    async ({ db, req, auth, query }) => {
      const headerStoreId = asText(req.headers['x-store-id']);
      const requestedStore = asText(query.storeId);
      let storeId = requestedStore || headerStoreId || auth.branchId;

      if (!isSystemAdmin(auth)) {
        const assigned = auth.branchIds?.length
          ? auth.branchIds
          : auth.branchId
            ? [auth.branchId]
            : [];
        if (requestedStore && !assigned.includes(requestedStore)) {
          throw forbidden('Bạn không có quyền truy cập tồn kho của chi nhánh khác.');
        }
        storeId = requestedStore || auth.branchId;
      }

      const page = clampPage(query.page);
      const size = clampSize(query.size, 50);
      const keyword = asText(query.keyword);
      const lowStockOnly = query.lowStockOnly === 'true' || query.lowStockOnly === '1';

      const where = [];
      const params = [];

      if (storeId) {
        where.push('i.branch_id = ?');
        params.push(storeId);
      }
      if (lowStockOnly) {
        where.push('i.quantity <= p.min_threshold');
      }
      if (keyword) {
        const like = `%${keyword}%`;
        where.push('(p.name LIKE ? OR i.sku LIKE ? OR p.barcode LIKE ?)');
        params.push(like, like, like);
      }

      const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const countRow = await db.get(
        `SELECT COUNT(*) AS total
         FROM inventory i
         JOIN products p ON p.sku = i.sku
         ${clause}`,
        ...params
      );
      const total = countRow?.total ?? 0;

      const rows = await db.all(
        `SELECT i.id, i.branch_id, i.sku, i.quantity, i.updated_at,
                p.name, p.category, p.unit, p.price, p.barcode, p.min_threshold,
                COALESCE(p.status, N'ACTIVE') AS product_status
         FROM inventory i
         JOIN products p ON p.sku = i.sku
         ${clause}
         ORDER BY i.sku
         OFFSET ${(page - 1) * size} ROWS FETCH NEXT ${size} ROWS ONLY`,
        ...params
      );

      return {
        data: rows.map((row) => ({
          inventoryId: row.id,
          storeId: row.branch_id,
          productId: row.sku,
          sku: row.sku,
          name: row.name,
          category: row.category,
          unit: row.unit,
          sellingPrice: row.price,
          barcode: row.barcode ?? null,
          quantity: row.quantity,
          minQuantity: row.min_threshold,
          isLowStock: row.quantity <= row.min_threshold,
          productStatus: row.product_status,
          updatedAt: row.updated_at,
        })),
        meta: { page, size, total },
      };
    },
    { permission: null }
  );

  // 2. INTERNAL: POST /internal/inventories/deduct (FR-IV-06a, BR-IV-01)
  router.post(
    '/internal/inventories/deduct',
    async ({ db, req }) => {
      const idempotencyKey = requireIdempotencyKey(req);
      const body = await readJsonBody(req);
      const storeId = asText(body.storeId);
      const orderId = asText(body.orderId);
      const items = Array.isArray(body.items) ? body.items : [];

      if (!storeId) throw badRequest('Thiếu storeId khi trừ kho.');
      if (items.length === 0) throw badRequest('Danh sách sản phẩm trừ kho không được rỗng.');

      return executeIdempotent(
        db,
        {
          key: idempotencyKey,
          serviceName: 'InventoryService',
          payload: { action: 'deduct', storeId, orderId, items },
        },
        () =>
          withTransaction(async (tx) => {
            const now = new Date();
            const deducted = [];

            for (const rawItem of items) {
              const sku = asText(rawItem.sku || rawItem.productId);
              const qty = Math.floor(Number(rawItem.quantity));
              if (!sku || !Number.isFinite(qty) || qty <= 0) {
                throw badRequest('Dòng sản phẩm trừ kho không hợp lệ.');
              }

              // Ràng buộc BR-IV-01 bắt buộc: UPDATE ... WHERE product_id = :sku AND store_id = :storeId AND quantity >= :qty
              const res = await tx.run(
                `UPDATE inventory
                 SET quantity = quantity - ?, updated_at = ?
                 WHERE branch_id = ? AND sku = ? AND quantity >= ?`,
                qty,
                now,
                storeId,
                sku,
                qty
              );

              if (res.changes === 0) {
                const current = await tx.get(
                  'SELECT quantity FROM inventory WHERE branch_id = ? AND sku = ?',
                  storeId,
                  sku
                );
                const available = current?.quantity ?? 0;
                throw new AppError(
                  409,
                  'INSUFFICIENT_STOCK',
                  `Không đủ hàng trong kho cho mã ${sku} (cần ${qty}, còn ${available}).`
                );
              }

              const updated = await tx.get(
                'SELECT quantity FROM inventory WHERE branch_id = ? AND sku = ?',
                storeId,
                sku
              );
              deducted.push({
                productId: sku,
                sku,
                deductedQuantity: qty,
                remainingQuantity: updated?.quantity ?? 0,
              });
            }

            return {
              data: {
                storeId,
                orderId: orderId || null,
                items: deducted,
                deductedAt: now.toISOString(),
              },
            };
          })
      );
    },
    { internal: true }
  );

  // 3. INTERNAL: POST /internal/inventories/restock (FR-IV-06b, UC-05b)
  router.post(
    '/internal/inventories/restock',
    async ({ db, req }) => {
      const idempotencyKey = requireIdempotencyKey(req);
      const body = await readJsonBody(req);
      const storeId = asText(body.storeId);
      const orderId = asText(body.orderId);
      const items = Array.isArray(body.items) ? body.items : [];

      if (!storeId) throw badRequest('Thiếu storeId khi hoàn kho.');
      if (items.length === 0) throw badRequest('Danh sách sản phẩm hoàn kho không được rỗng.');

      return executeIdempotent(
        db,
        {
          key: idempotencyKey,
          serviceName: 'InventoryService',
          payload: { action: 'restock', storeId, orderId, items },
        },
        () =>
          withTransaction(async (tx) => {
            const now = new Date();
            const restored = [];

            for (const rawItem of items) {
              const sku = asText(rawItem.sku || rawItem.productId);
              const qty = Math.floor(Number(rawItem.quantity));
              if (!sku || !Number.isFinite(qty) || qty <= 0) {
                throw badRequest('Dòng sản phẩm hoàn kho không hợp lệ.');
              }

              const res = await tx.run(
                `UPDATE inventory
                 SET quantity = quantity + ?, updated_at = ?
                 WHERE branch_id = ? AND sku = ?`,
                qty,
                now,
                storeId,
                sku
              );

              if (res.changes === 0) {
                const newRowId = `i_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
                await tx.run(
                  'INSERT INTO inventory (id, branch_id, sku, quantity, updated_at) VALUES (?, ?, ?, ?, ?)',
                  newRowId,
                  storeId,
                  sku,
                  qty,
                  now
                );
              }

              const updated = await tx.get(
                'SELECT quantity FROM inventory WHERE branch_id = ? AND sku = ?',
                storeId,
                sku
              );
              restored.push({
                productId: sku,
                sku,
                restoredQuantity: qty,
                currentQuantity: updated?.quantity ?? qty,
              });
            }

            return {
              data: {
                storeId,
                orderId: orderId || null,
                items: restored,
                restoredAt: now.toISOString(),
              },
            };
          })
      );
    },
    { internal: true }
  );
};
