/**
 * Repository đơn hàng: lọc theo chi nhánh / trạng thái / thu ngân / mốc thời
 * gian, phân trang, huỷ đơn và hoàn tồn.
 */
import crypto from 'node:crypto';
import { mapOrder, mapOrderItem } from '../db/rows.mjs';
import { callInternalService } from '../v1/httpClient.mjs';
import { fetchInternalProductsList, isSeparatedSoaDb } from '../v1/crossServiceLookup.mjs';

const deriveLegacyRestockKey = (orderId) => {
  const candidate = `legacy-restock:${orderId}`;
  if (candidate.length <= 64) return candidate;
  return `legacy-restock:${crypto.createHash('sha256').update(String(orderId)).digest('hex').slice(0, 48)}`;
};

const selectOrderItems = async (db, orderId) =>
  (
    await db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', orderId)
  ).map(mapOrderItem);

export const findOrderRow = (db, orderId) =>
  db.get('SELECT * FROM orders WHERE id = ?', orderId);

export const getOrder = async (db, orderId) => {
  const row = await findOrderRow(db, orderId);
  if (!row) return null;
  return mapOrder(row, await selectOrderItems(db, orderId));
};

/**
 * Danh sách đơn hàng. `since` là ISO string (đã tính theo period ở service).
 * Trả mảng đơn kèm items, sắp xếp mới nhất trước.
 */
export const listOrders = async (db, { branchId, status, cashierId, since, until, page, limit }) => {
  const where = [];
  const params = [];

  if (branchId) {
    where.push('branch_id = ?');
    params.push(branchId);
  }
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  if (cashierId) {
    where.push('cashier_id = ?');
    params.push(cashierId);
  }
  if (since) {
    where.push('created_at >= ?');
    params.push(since);
  }
  if (until) {
    where.push('created_at < ?');
    params.push(until);
  }

  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const pagination =
    Number.isInteger(limit) && limit > 0 && Number.isInteger(page) && page > 0
      ? ` OFFSET ${(page - 1) * limit} ROWS FETCH NEXT ${limit} ROWS ONLY`
      : '';

  const rows = await db.all(
    `SELECT * FROM orders ${clause} ORDER BY created_at DESC, id DESC${pagination}`,
    ...params
  );

  if (rows.length === 0) return [];

  const placeholders = rows.map(() => '?').join(', ');
  const items = await db.all(
    `SELECT * FROM order_items WHERE order_id IN (${placeholders}) ORDER BY id`,
    ...rows.map((row) => row.id)
  );

  return rows.map((row) =>
    mapOrder(
      row,
      items.filter((item) => item.order_id === row.id).map(mapOrderItem)
    )
  );
};

export const markOrderCancelled = async (db, orderId, reason, at) =>
  (
    await db.run(
      'UPDATE orders SET status = ?, cancel_reason = ?, cancelled_at = ? WHERE id = ?',
      'CANCELLED',
      reason,
      at,
      orderId
    )
  ).changes;

/**
 * Hoàn tồn cho đơn đã COMPLETED bị huỷ: cộng lại đúng số lượng từng dòng vào
 * kho của chi nhánh bán. Khớp theo SKU (dữ liệu cũ không có SKU thì theo tên).
 * Trả về các dòng đã hoàn để ghi log.
 */
export const restockOrder = async (db, orderId, branchId) => {
  const items = await db.all('SELECT * FROM order_items WHERE order_id = ?', orderId);

  if (isSeparatedSoaDb(db, 'inventory')) {
    if (items.length === 0) return [];
    const needsNameLookup = items.some((item) => !item.sku);
    const productsByName = needsNameLookup
      ? new Map((await fetchInternalProductsList()).map((p) => [p.name, p]))
      : null;

    const restockItems = [];
    for (const item of items) {
      const sku = item.sku || productsByName?.get(item.name)?.sku;
      if (!sku) continue;
      restockItems.push({ productId: sku, sku, quantity: item.quantity });
    }
    if (restockItems.length === 0) return [];

    await callInternalService({
      service: 'inventory',
      method: 'POST',
      path: '/internal/inventories/restock',
      body: { storeId: branchId, orderId, items: restockItems },
      caller: 'order-service-legacy',
      idempotencyKey: deriveLegacyRestockKey(orderId),
    });

    return restockItems.map((item) => `${item.sku} +${item.quantity}`);
  }

  const restored = [];
  const at = new Date();

  for (const item of items) {
    const row = item.sku
      ? await db.get('SELECT id, sku FROM inventory WHERE branch_id = ? AND sku = ?', branchId, item.sku)
      : await db.get(
          `SELECT i.id, i.sku FROM inventory i JOIN products p ON p.sku = i.sku
           WHERE i.branch_id = ? AND p.name = ?`,
          branchId,
          item.name
        );

    if (!row) continue;
    await db.run(
      'UPDATE inventory SET quantity = quantity + ?, updated_at = ? WHERE id = ?',
      item.quantity,
      at,
      row.id
    );
    restored.push(`${row.sku} +${item.quantity}`);
  }

  return restored;
};
