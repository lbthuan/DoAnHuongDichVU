import { newId } from '../utils/ids.mjs';
import {
  fetchInternalProductsMap,
  fetchInternalStoresMap,
  isSeparatedSoaDb,
} from '../v1/crossServiceLookup.mjs';

const dateOnly = (value) => value instanceof Date
  ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
  : String(value).slice(0, 10);

const mapLot = (row) => ({
  id: row.id,
  branchId: row.branch_id,
  sku: row.sku,
  productName: row.product_name,
  unit: row.unit,
  branchName: row.branch_name,
  sourceTransferId: row.source_transfer_id ?? null,
  sourceReceiptCode: row.source_receipt_code ?? null,
  remainingQuantity: Number(row.remaining_quantity),
  ...(row.expiry_date ? { expiryDate: dateOnly(row.expiry_date) } : {}),
});

const mapDisposal = (row) => ({
  id: row.id,
  code: row.code,
  branchId: row.branch_id,
  branchName: row.branch_name,
  lotId: row.lot_id,
  sku: row.sku,
  productName: row.product_name,
  quantity: Number(row.quantity),
  unit: row.unit,
  ...(row.expiry_date ? { expiryDate: dateOnly(row.expiry_date) } : {}),
  reason: row.reason,
  ...(row.note ? { note: row.note } : {}),
  createdByUserId: row.created_by_user_id,
  createdByName: row.created_by_name,
  createdAt: row.created_at,
  evidenceCount: Number(row.evidence_count ?? 0),
});

export const listExpiryLots = async (db, { branchId, sku, status = 'ALL' }) => {
  const conditions = ['lot.remaining_quantity > 0'];
  const params = [];
  if (branchId) { conditions.push('lot.branch_id = ?'); params.push(branchId); }
  if (sku) { conditions.push('lot.sku = ?'); params.push(sku); }
  if (status === 'EXPIRED') conditions.push('lot.expiry_date < CAST(SYSUTCDATETIME() AS date)');
  else if (status === 'UPCOMING') conditions.push('lot.expiry_date >= CAST(SYSUTCDATETIME() AS date)');
  else if (status !== 'ALL') throw new Error('Unsupported expiry lot status');
  if (isSeparatedSoaDb(db, 'StoreCatalogDB') || isSeparatedSoaDb(db, 'StoreIdentityDB')) {
    const [rawRows, productsMap, storesMap] = await Promise.all([
      db.all(
        `SELECT lot.*, st.code AS source_receipt_code
         FROM inventory_lots lot
         LEFT JOIN stock_transfers st ON st.id = lot.source_transfer_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY lot.expiry_date, lot.created_at`,
        ...params
      ),
      fetchInternalProductsMap(),
      fetchInternalStoresMap(),
    ]);
    const rows = rawRows
      .map((row) => {
        const p = productsMap.get(row.sku);
        return {
          ...row,
          product_name: p?.name ?? row.sku,
          unit: p?.unit ?? '',
          branch_name: storesMap.get(row.branch_id)?.name ?? row.branch_id,
        };
      })
      .sort(
        (a, b) =>
          String(a.expiry_date ?? '9999-12-31').localeCompare(String(b.expiry_date ?? '9999-12-31')) ||
          String(a.product_name).localeCompare(String(b.product_name))
      );
    return rows.map(mapLot);
  }
  const rows = await db.all(
    `SELECT lot.*, p.name AS product_name, p.unit, b.name AS branch_name, st.code AS source_receipt_code
     FROM inventory_lots lot
     JOIN products p ON p.sku = lot.sku
     JOIN branches b ON b.id = lot.branch_id
     LEFT JOIN stock_transfers st ON st.id = lot.source_transfer_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY lot.expiry_date, p.name, lot.created_at`,
    ...params
  );
  return rows.map(mapLot);
};

export const findExpiryLot = async (db, lotId) => {
  if (isSeparatedSoaDb(db, 'StoreCatalogDB') || isSeparatedSoaDb(db, 'StoreIdentityDB')) {
    const [rawRow, productsMap, storesMap] = await Promise.all([
      db.get(
        `SELECT lot.*, st.code AS source_receipt_code
         FROM inventory_lots lot
         LEFT JOIN stock_transfers st ON st.id = lot.source_transfer_id
         WHERE lot.id = ?`,
        lotId
      ),
      fetchInternalProductsMap(),
      fetchInternalStoresMap(),
    ]);
    if (!rawRow) return null;
    const p = productsMap.get(rawRow.sku);
    const row = {
      ...rawRow,
      product_name: p?.name ?? rawRow.sku,
      unit: p?.unit ?? '',
      branch_name: storesMap.get(rawRow.branch_id)?.name ?? rawRow.branch_id,
    };
    return { ...mapLot(row), expiryDate: row.expiry_date ? dateOnly(row.expiry_date) : null };
  }
  const row = await db.get(
    `SELECT lot.*, p.name AS product_name, p.unit, b.name AS branch_name, st.code AS source_receipt_code
     FROM inventory_lots lot
     JOIN products p ON p.sku = lot.sku
     JOIN branches b ON b.id = lot.branch_id
     LEFT JOIN stock_transfers st ON st.id = lot.source_transfer_id
     WHERE lot.id = ?`,
    lotId
  );
  return row ? { ...mapLot(row), expiryDate: row.expiry_date ? dateOnly(row.expiry_date) : null } : null;
};

export const addInventoryLot = (db, { id = newId('lot'), branchId, sku, sourceTransferId, quantity, expiryDate }) =>
  db.run(
    `INSERT INTO inventory_lots (id, branch_id, sku, source_transfer_id, received_quantity,
       remaining_quantity, expiry_date, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, SYSUTCDATETIME())`,
    id, branchId, sku, sourceTransferId ?? null, quantity, quantity, expiryDate ?? null
  );

export const decrementInventoryLot = (db, lotId, quantity) =>
  db.run(
    `UPDATE inventory_lots SET remaining_quantity = remaining_quantity - ?
     WHERE id = ? AND remaining_quantity >= ? AND expiry_date < CAST(SYSUTCDATETIME() AS date)`,
    quantity, lotId, quantity
  );

/** Trừ tồn của một lô, không đòi lô phải hết hạn (dùng khi hủy theo số lượng). */
export const consumeInventoryLot = (db, lotId, quantity) =>
  db.run(
    `UPDATE inventory_lots SET remaining_quantity = remaining_quantity - ?
     WHERE id = ? AND remaining_quantity >= ?`,
    quantity, lotId, quantity
  );

export const isExpiryDatePastToday = async (db, expiryDate) => {
  const row = await db.get(
    'SELECT CASE WHEN ? < CAST(SYSUTCDATETIME() AS date) THEN 1 ELSE 0 END AS is_expired',
    expiryDate
  );
  return !!row?.is_expired;
};

export const adjustReceiptLot = async (db, { branchId, sku, sourceTransferId, delta, expiryDate }) => {
  const lot = await db.get(
    `SELECT TOP 1 id FROM inventory_lots
     WHERE branch_id = ? AND sku = ? AND source_transfer_id = ?
     ORDER BY created_at, id`,
    branchId, sku, sourceTransferId
  );
  if (delta > 0) {
    if (lot) {
      return db.run(
        `UPDATE inventory_lots SET received_quantity = received_quantity + ?,
           remaining_quantity = remaining_quantity + ? WHERE id = ?`,
        delta, delta, lot.id
      );
    }
    return addInventoryLot(db, { branchId, sku, sourceTransferId, quantity: delta, expiryDate });
  }
  if (delta < 0) {
    const amount = -delta;
    const target = lot ?? await db.get(
      `SELECT TOP 1 id FROM inventory_lots WHERE branch_id = ? AND sku = ?
       AND source_transfer_id IS NULL AND expiry_date IS NULL AND remaining_quantity >= ?
       ORDER BY created_at, id`,
      branchId, sku, amount
    );
    if (!target) return { changes: 0 };
    return db.run(
      `UPDATE inventory_lots SET received_quantity = received_quantity - ?,
         remaining_quantity = remaining_quantity - ?
       WHERE id = ? AND remaining_quantity >= ? AND received_quantity >= ?`,
      amount, amount, target.id, amount, amount
    );
  }
  return { changes: 1 };
};

export const consumeInventoryLots = async (db, { branchId, sku, quantity }) => {
  const rows = await db.all(
    `SELECT id, remaining_quantity FROM inventory_lots WITH (UPDLOCK, ROWLOCK)
     WHERE branch_id = ? AND sku = ? AND remaining_quantity > 0
     ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date, created_at, id`,
    branchId, sku
  );
  let left = quantity;
  for (const lot of rows) {
    if (left <= 0) break;
    const take = Math.min(left, Number(lot.remaining_quantity));
    const result = await db.run(
      'UPDATE inventory_lots SET remaining_quantity = remaining_quantity - ? WHERE id = ? AND remaining_quantity >= ?',
      take, lot.id, take
    );
    if (result.changes !== 1) return false;
    left -= take;
  }
  return left === 0;
};

export const transferInventoryLots = async (db, {
  fromBranchId, toBranchId, sku, quantity, receivedQuantity, transferId,
}) => {
  const lots = await db.all(
    `SELECT id, remaining_quantity, expiry_date FROM inventory_lots WITH (UPDLOCK, ROWLOCK)
     WHERE branch_id = ? AND sku = ? AND remaining_quantity > 0
     ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date, created_at, id`,
    fromBranchId, sku
  );
  let toConsume = quantity;
  let toReceive = receivedQuantity;
  for (const lot of lots) {
    if (toConsume <= 0) break;
    const quantityFromLot = Math.min(toConsume, Number(lot.remaining_quantity));
    const consumed = await db.run(
      'UPDATE inventory_lots SET remaining_quantity = remaining_quantity - ? WHERE id = ? AND remaining_quantity >= ?',
      quantityFromLot, lot.id, quantityFromLot
    );
    if (consumed.changes !== 1) return false;
    const carried = Math.min(toReceive, quantityFromLot);
    if (carried > 0) {
      await addInventoryLot(db, {
        branchId: toBranchId,
        sku,
        sourceTransferId: transferId,
        quantity: carried,
        expiryDate: lot.expiry_date ? dateOnly(lot.expiry_date) : null,
      });
      toReceive -= carried;
    }
    toConsume -= quantityFromLot;
  }
  return toConsume === 0 && toReceive === 0;
};

export const insertExpiredDisposal = (db, disposal) =>
  db.run(
    `INSERT INTO expired_disposals
       (id, code, branch_id, lot_id, sku, product_name, quantity, unit, expiry_date,
        reason, note, created_by_user_id, created_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, N'EXPIRED', ?, ?, ?, SYSUTCDATETIME())`,
    disposal.id, disposal.code, disposal.branchId, disposal.lotId, disposal.sku,
    disposal.productName, disposal.quantity, disposal.unit, disposal.expiryDate,
    disposal.note ?? null, disposal.createdByUserId, disposal.createdByName
  );

export const insertDisposalEvidence = async (db, disposalId, evidence) => {
  for (const file of evidence) {
    await db.run(
      `INSERT INTO expired_disposal_evidence (id, disposal_id, file_name, mime_type, data_base64)
       VALUES (?, ?, ?, ?, ?)`,
      newId('ev'), disposalId, file.fileName, file.mimeType, file.dataBase64
    );
  }
};

const disposalSelect = `
  SELECT d.*, b.name AS branch_name, COUNT(e.id) AS evidence_count
  FROM expired_disposals d
  JOIN branches b ON b.id = d.branch_id
  LEFT JOIN expired_disposal_evidence e ON e.disposal_id = d.id`;

export const listExpiredDisposals = async (db, { branchId, limit = 50, offset = 0 }) => {
  const where = branchId ? 'WHERE d.branch_id = ?' : '';
  if (isSeparatedSoaDb(db, 'StoreIdentityDB')) {
    const [rawRows, count, storesMap] = await Promise.all([
      db.all(
        `SELECT d.*, COUNT(e.id) AS evidence_count
         FROM expired_disposals d
         LEFT JOIN expired_disposal_evidence e ON e.disposal_id = d.id
         ${where}
         GROUP BY d.id, d.code, d.branch_id, d.lot_id, d.sku, d.product_name, d.quantity,
           d.unit, d.expiry_date, d.reason, d.note, d.created_by_user_id, d.created_by_name,
           d.created_at
         ORDER BY d.created_at DESC, d.id DESC OFFSET ? ROWS FETCH NEXT ? ROWS ONLY`,
        ...(branchId ? [branchId, offset, limit] : [offset, limit])
      ),
      db.get(
        `SELECT COUNT(*) AS total FROM expired_disposals d ${where}`,
        ...(branchId ? [branchId] : [])
      ),
      fetchInternalStoresMap(),
    ]);
    const rows = rawRows.map((row) => ({
      ...row,
      branch_name: storesMap.get(row.branch_id)?.name ?? row.branch_id,
    }));
    return { items: rows.map(mapDisposal), total: Number(count?.total ?? 0), limit, offset };
  }
  const rows = await db.all(
    `${disposalSelect} ${where}
     GROUP BY d.id, d.code, d.branch_id, d.lot_id, d.sku, d.product_name, d.quantity,
       d.unit, d.expiry_date, d.reason, d.note, d.created_by_user_id, d.created_by_name,
       d.created_at, b.name
     ORDER BY d.created_at DESC, d.id DESC OFFSET ? ROWS FETCH NEXT ? ROWS ONLY`,
    ...(branchId ? [branchId, offset, limit] : [offset, limit])
  );
  const count = await db.get(
    `SELECT COUNT(*) AS total FROM expired_disposals d ${where}`,
    ...(branchId ? [branchId] : [])
  );
  return { items: rows.map(mapDisposal), total: Number(count?.total ?? 0), limit, offset };
};

export const findExpiredDisposal = async (db, disposalId) => {
  if (isSeparatedSoaDb(db, 'StoreIdentityDB')) {
    const [rawRow, storesMap] = await Promise.all([
      db.get(
        `SELECT d.*, COUNT(e.id) AS evidence_count
         FROM expired_disposals d
         LEFT JOIN expired_disposal_evidence e ON e.disposal_id = d.id
         WHERE d.id = ?
         GROUP BY d.id, d.code, d.branch_id, d.lot_id, d.sku, d.product_name, d.quantity,
           d.unit, d.expiry_date, d.reason, d.note, d.created_by_user_id, d.created_by_name,
           d.created_at`,
        disposalId
      ),
      fetchInternalStoresMap(),
    ]);
    if (!rawRow) return null;
    return mapDisposal({
      ...rawRow,
      branch_name: storesMap.get(rawRow.branch_id)?.name ?? rawRow.branch_id,
    });
  }
  const row = await db.get(
    `${disposalSelect} WHERE d.id = ?
     GROUP BY d.id, d.code, d.branch_id, d.lot_id, d.sku, d.product_name, d.quantity,
       d.unit, d.expiry_date, d.reason, d.note, d.created_by_user_id, d.created_by_name,
       d.created_at, b.name`,
    disposalId
  );
  return row ? mapDisposal(row) : null;
};

export const listDisposalEvidence = (db, disposalId) =>
  db.all(
    `SELECT id, file_name, mime_type, data_base64, created_at
     FROM expired_disposal_evidence WHERE disposal_id = ? ORDER BY created_at, id`,
    disposalId
  );
