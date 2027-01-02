/**
 * Service phiếu kiểm kê (M9–M10):
 * DRAFT (tạo phiếu, chụp tồn hệ thống) → COUNTED (nhập đủ số đếm thực tế)
 * → CLOSED (chốt, điều chỉnh tồn kho theo chênh lệch). Huỷ trước khi chốt → CANCELLED.
 * Chỉ Admin hoặc chi nhánh của phiếu mới thao tác; phiếu đã chốt / đã huỷ không sửa được (409).
 */
import { withTransaction } from '../db/connection.mjs';
import {
  assertCanWrite,
  canAccessBranch,
  effectiveBranchId,
  isSystemAdmin,
} from '../middleware/auth.mjs';
import { AppError, badRequest, forbidden, notFound } from '../utils/errors.mjs';
import { newId } from '../utils/ids.mjs';
import {
  fetchInternalProductsMap,
  fetchInternalStoresMap,
  isSeparatedSoaDb,
} from '../v1/crossServiceLookup.mjs';

const asText = (value) => (typeof value === 'string' ? value.trim() : '');
const STATUSES = ['DRAFT', 'COUNTED', 'CLOSED', 'CANCELLED'];

const toIso = (value) => (value instanceof Date ? value.toISOString() : value ?? null);

const mapAuditRow = (row) => ({
  id: row.id,
  branchId: row.branch_id,
  branchName: row.branch_name ?? null,
  status: row.status,
  note: row.note ?? null,
  createdByName: row.created_by_name,
  createdAt: toIso(row.created_at),
  closedByName: row.closed_by_name ?? null,
  closedAt: toIso(row.closed_at),
  itemCount: Number(row.item_count ?? 0),
  countedItemCount: Number(row.counted_item_count ?? 0),
});

const mapItem = (row) => ({
  sku: row.sku,
  productName: row.product_name,
  unit: row.unit,
  systemQuantity: Number(row.system_quantity ?? 0),
  countedQuantity: row.counted_quantity ?? null,
  difference: row.difference ?? null,
});

const getAudit = async (db, id) => {
  const separatedIdentity = isSeparatedSoaDb(db, 'StoreIdentityDB');
  const [rawRow, storesMap] = await Promise.all([
    separatedIdentity
      ? db.get(
          `SELECT a.id, a.branch_id, a.status, a.note,
                  a.created_by_user_id, a.created_by_name, a.created_at,
                  a.closed_by_name, a.closed_at
           FROM stock_audits a
           WHERE a.id = ?`,
          id
        )
      : db.get(
          `SELECT a.id, a.branch_id, b.name AS branch_name, a.status, a.note,
                  a.created_by_user_id, a.created_by_name, a.created_at,
                  a.closed_by_name, a.closed_at
           FROM stock_audits a
           LEFT JOIN branches b ON b.id = a.branch_id
           WHERE a.id = ?`,
          id
        ),
    separatedIdentity ? fetchInternalStoresMap() : Promise.resolve(null),
  ]);
  if (!rawRow) return null;
  const row = separatedIdentity
    ? { ...rawRow, branch_name: storesMap.get(rawRow.branch_id)?.name ?? null }
    : rawRow;
  const items = await db.all(
    `SELECT sku, product_name, unit, system_quantity, counted_quantity, difference
     FROM stock_audit_items
     WHERE audit_id = ?
     ORDER BY sku`,
    id
  );
  const mappedItems = items.map(mapItem);
  const countedItemCount = mappedItems.filter((item) => item.countedQuantity !== null).length;
  return {
    ...mapAuditRow({ ...row, item_count: mappedItems.length }),
    itemCount: mappedItems.length,
    countedItemCount,
    items: mappedItems,
  };
};

const assertAccess = (auth, audit) => {
  if (!canAccessBranch(auth, audit.branchId)) {
    throw forbidden('Bạn chỉ thao tác được phiếu kiểm kê của chi nhánh mình.');
  }
};

const assertNotLocked = (audit) => {
  if (audit.status === 'CLOSED' || audit.status === 'CANCELLED') {
    throw new AppError(
      409,
      'AUDIT_ALREADY_LOCKED',
      audit.status === 'CLOSED'
        ? 'Phiếu kiểm kê đã chốt, không sửa được.'
        : 'Phiếu kiểm kê đã huỷ, không sửa được.'
    );
  }
};

export const list = async (db, auth, query = {}) => {
  const requestedStore = asText(query.storeId) || asText(query.branchId) || null;
  const storeId = effectiveBranchId(auth, requestedStore);
  const status = asText(query.status).toUpperCase();
  if (status && !STATUSES.includes(status)) {
    throw badRequest('Trạng thái phiếu kiểm kê không hợp lệ.', { status: 'Không hợp lệ' });
  }

  const where = [];
  const params = [];
  if (storeId) {
    where.push('a.branch_id = ?');
    params.push(storeId);
  }
  if (status) {
    where.push('a.status = ?');
    params.push(status);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

  const countRow = await db.get(`SELECT COUNT(*) AS total FROM stock_audits a ${clause}`, ...params);
  const total = Number(countRow?.total ?? 0);

  const page = query.page !== undefined ? Number.parseInt(query.page, 10) : undefined;
  const size = query.size !== undefined ? Number.parseInt(query.size, 10) : undefined;
  const usePaging = Number.isInteger(page) && page > 0 && Number.isInteger(size) && size > 0;

  const separatedIdentity = isSeparatedSoaDb(db, 'StoreIdentityDB');
  let sql = separatedIdentity
    ? `SELECT a.id, a.branch_id, a.status, a.note,
              a.created_by_name, a.created_at, a.closed_by_name, a.closed_at,
              (SELECT COUNT(*) FROM stock_audit_items i WHERE i.audit_id = a.id) AS item_count,
              (SELECT COUNT(*) FROM stock_audit_items i
               WHERE i.audit_id = a.id AND i.counted_quantity IS NOT NULL) AS counted_item_count
       FROM stock_audits a
       ${clause}
       ORDER BY a.created_at DESC, a.id DESC`
    : `SELECT a.id, a.branch_id, b.name AS branch_name, a.status, a.note,
            a.created_by_name, a.created_at, a.closed_by_name, a.closed_at,
            (SELECT COUNT(*) FROM stock_audit_items i WHERE i.audit_id = a.id) AS item_count,
            (SELECT COUNT(*) FROM stock_audit_items i
             WHERE i.audit_id = a.id AND i.counted_quantity IS NOT NULL) AS counted_item_count
     FROM stock_audits a
     LEFT JOIN branches b ON b.id = a.branch_id
     ${clause}
     ORDER BY a.created_at DESC, a.id DESC`;
  const pagingParams = [...params];
  if (usePaging) {
    const offset = (page - 1) * size;
    sql += ' OFFSET ? ROWS FETCH NEXT ? ROWS ONLY';
    pagingParams.push(offset, Math.min(size, 100));
  }
  const [rawRows, storesMap] = await Promise.all([
    db.all(sql, ...pagingParams),
    separatedIdentity ? fetchInternalStoresMap() : Promise.resolve(null),
  ]);
  const rows = separatedIdentity
    ? rawRows.map((row) => ({ ...row, branch_name: storesMap.get(row.branch_id)?.name ?? null }))
    : rawRows;

  const meta = { total };
  if (usePaging) {
    meta.page = page;
    meta.size = size;
    meta.totalPages = Math.max(1, Math.ceil(total / size));
  }
  return { data: rows.map(mapAuditRow), meta };
};

export const getById = async (db, auth, id) => {
  const audit = await getAudit(db, id);
  if (!audit) throw notFound('Không tìm thấy phiếu kiểm kê.');
  assertAccess(auth, audit);
  return { data: audit };
};

export const create = async (db, auth, body = {}, options = {}) => {
  const runTx = options.runTx ?? withTransaction;

  const branchId =
    asText(body.storeId) ||
    asText(body.branchId) ||
    (isSystemAdmin(auth) ? '' : asText(auth.branchId));
  if (!branchId) {
    throw badRequest('Thiếu chi nhánh kiểm kê.', { storeId: 'Bắt buộc' });
  }
  const branch = await assertCanWrite(db, auth, branchId);

  let inventoryRows;
  if (isSeparatedSoaDb(db, 'StoreCatalogDB')) {
    const [rawInv, productsMap] = await Promise.all([
      db.all('SELECT sku, quantity FROM inventory WHERE branch_id = ? ORDER BY sku', branchId),
      fetchInternalProductsMap(),
    ]);
    inventoryRows = rawInv.map((row) => {
      const p = productsMap.get(row.sku);
      return { sku: row.sku, quantity: row.quantity, name: p?.name ?? row.sku, unit: p?.unit ?? '' };
    });
  } else {
    inventoryRows = await db.all(
      `SELECT i.sku, i.quantity, p.name, p.unit
       FROM inventory i
       JOIN products p ON p.sku = i.sku
       WHERE i.branch_id = ?
       ORDER BY i.sku`,
      branchId
    );
  }

  let rows = inventoryRows;
  if (Array.isArray(body.items)) {
    const requested = body.items
      .map((entry) => asText(typeof entry === 'string' ? entry : entry?.sku || entry?.productId))
      .filter(Boolean);
    if (requested.length === 0) {
      throw badRequest('Danh sách mặt hàng kiểm kê không được rỗng.', { items: 'Không được rỗng' });
    }
    const bySku = new Map(inventoryRows.map((row) => [row.sku, row]));
    const seen = new Set();
    rows = [];
    for (const sku of requested) {
      if (seen.has(sku)) continue;
      seen.add(sku);
      const row = bySku.get(sku);
      if (!row) {
        throw new AppError(
          400,
          'INVALID_ITEM',
          `Mặt hàng ${sku} không có trong kho chi nhánh này.`,
          { items: 'Mặt hàng không hợp lệ' }
        );
      }
      rows.push(row);
    }
  }

  if (rows.length === 0) {
    throw badRequest('Chi nhánh chưa có mặt hàng nào để kiểm kê.');
  }

  const note = asText(body.note).slice(0, 500) || null;
  const id = newId('a');
  const now = new Date();

  return runTx(async (tx) => {
    await tx.run(
      `INSERT INTO stock_audits
         (id, branch_id, status, note, created_by_user_id, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      branchId,
      'DRAFT',
      note,
      auth.id ?? null,
      auth.name ?? 'Ẩn danh',
      now
    );
    for (const row of rows) {
      await tx.run(
        `INSERT INTO stock_audit_items
           (audit_id, sku, product_name, unit, system_quantity, counted_quantity, difference)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        id,
        row.sku,
        row.name,
        row.unit,
        Number(row.quantity ?? 0),
        null,
        null
      );
    }
    return {
      data: await getAudit(tx, id),
      message: `Đã tạo phiếu kiểm kê cho ${branch.name ?? branchId}`,
    };
  });
};

const toCountedQuantity = (raw, index) => {
  if (raw === null || raw === undefined || raw === '') {
    throw badRequest(`Thiếu số đếm thực tế ở dòng ${index + 1}.`, {
      [`items.${index}.countedQuantity`]: 'Bắt buộc',
    });
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    throw badRequest(`Số đếm thực tế ở dòng ${index + 1} phải là số nguyên không âm.`, {
      [`items.${index}.countedQuantity`]: 'Phải là số nguyên ≥ 0',
    });
  }
  return value;
};

/** M9: ghi số đếm thực tế. Khi mọi dòng đã có số đếm, phiếu chuyển COUNTED. */
export const updateCount = async (db, auth, id, body = {}, options = {}) => {
  const runTx = options.runTx ?? withTransaction;
  return runTx(async (tx) => {
    const audit = await getAudit(tx, id);
    if (!audit) throw notFound('Không tìm thấy phiếu kiểm kê.');
    assertAccess(auth, audit);
    assertNotLocked(audit);

    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0) {
      throw badRequest('Thiếu danh sách số đếm thực tế.', { items: 'Không được rỗng' });
    }

    const bySku = new Map(audit.items.map((item) => [item.sku, item]));
    const updates = [];
    for (const [index, entry] of rawItems.entries()) {
      const sku = asText(entry?.sku || entry?.productId);
      const item = bySku.get(sku);
      if (!item) {
        throw new AppError(
          400,
          'INVALID_ITEM',
          `Mặt hàng ${sku || '(trống)'} không có trong phiếu kiểm kê.`,
          { [`items.${index}.sku`]: 'Không thuộc phiếu' }
        );
      }
      const countedQuantity = toCountedQuantity(entry?.countedQuantity, index);
      updates.push({ sku, systemQuantity: item.systemQuantity, countedQuantity });
    }

    for (const update of updates) {
      await tx.run(
        `UPDATE stock_audit_items
         SET counted_quantity = ?, difference = ?
         WHERE audit_id = ? AND sku = ?`,
        update.countedQuantity,
        update.countedQuantity - update.systemQuantity,
        id,
        update.sku
      );
    }

    const refreshed = await getAudit(tx, id);
    const allCounted = refreshed.items.every((item) => item.countedQuantity !== null);
    const nextStatus = allCounted ? 'COUNTED' : 'DRAFT';
    if (nextStatus !== refreshed.status) {
      await tx.run('UPDATE stock_audits SET status = ? WHERE id = ?', nextStatus, id);
    }

    return {
      data: await getAudit(tx, id),
      message: allCounted ? 'Đã nhập đủ số đếm, phiếu sẵn sàng chốt.' : 'Đã lưu số đếm thực tế.',
    };
  });
};

/** Huỷ phiếu chưa chốt (DRAFT / COUNTED): Admin hoặc chi nhánh của phiếu. */
export const cancel = async (db, auth, id, options = {}) => {
  const runTx = options.runTx ?? withTransaction;
  return runTx(async (tx) => {
    const audit = await getAudit(tx, id);
    if (!audit) throw notFound('Không tìm thấy phiếu kiểm kê.');
    assertAccess(auth, audit);
    assertNotLocked(audit);

    await tx.run("UPDATE stock_audits SET status = 'CANCELLED' WHERE id = ?", id);
    return { data: await getAudit(tx, id), message: 'Đã huỷ phiếu kiểm kê' };
  });
};

/** M10: chốt phiếu COUNTED — tính chênh lệch và điều chỉnh tồn kho, khoá phiếu. */
export const close = async (db, auth, id, options = {}) => {
  const runTx = options.runTx ?? withTransaction;
  return runTx(async (tx) => {
    const audit = await getAudit(tx, id);
    if (!audit) throw notFound('Không tìm thấy phiếu kiểm kê.');
    assertAccess(auth, audit);
    assertNotLocked(audit);
    if (audit.status !== 'COUNTED') {
      throw new AppError(
        409,
        'AUDIT_NOT_COUNTED',
        'Phiếu kiểm kê chưa nhập đủ số đếm thực tế.'
      );
    }
    if (audit.items.some((item) => item.countedQuantity === null)) {
      throw new AppError(
        400,
        'AUDIT_ITEMS_INCOMPLETE',
        'Còn mặt hàng chưa có số đếm thực tế.'
      );
    }

    const now = new Date();
    const adjustments = [];
    for (const item of audit.items) {
      const difference = item.countedQuantity - item.systemQuantity;
      if (difference === 0) continue;

      const res = await tx.run(
        `UPDATE inventory
         SET quantity = ?, updated_at = ?
         WHERE branch_id = ? AND sku = ?`,
        item.countedQuantity,
        now,
        audit.branchId,
        item.sku
      );
      if (res.changes === 0) {
        await tx.run(
          `INSERT INTO inventory (id, branch_id, sku, quantity, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
          newId('i'),
          audit.branchId,
          item.sku,
          item.countedQuantity,
          now
        );
      }
      adjustments.push({
        sku: item.sku,
        productName: item.productName,
        unit: item.unit,
        systemQuantity: item.systemQuantity,
        countedQuantity: item.countedQuantity,
        difference,
      });
    }

    await tx.run(
      `UPDATE stock_audits
       SET status = 'CLOSED', closed_by_name = ?, closed_at = ?
       WHERE id = ?`,
      auth.name ?? 'Ẩn danh',
      now,
      id
    );

    const closed = await getAudit(tx, id);
    return {
      data: { ...closed, adjustments },
      message: 'Đã chốt phiếu kiểm kê và cập nhật tồn kho',
    };
  });
};
