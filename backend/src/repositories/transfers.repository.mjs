/**
 * Repository phiếu kho (IMPORT / TRANSFER): đọc danh sách, chi tiết, tạo mới,
 * cập nhật trạng thái và lưu chi tiết báo thiếu.
 */
import { mapShortageLine, mapTransfer, mapTransferItem } from '../db/rows.mjs';
import { fetchInternalStoresMap, isSeparatedSoaDb } from '../v1/crossServiceLookup.mjs';

const selectItems = async (db, transferId) =>
  (
    await db.all(
      'SELECT * FROM stock_transfer_items WHERE transfer_id = ? ORDER BY id',
      transferId
    )
  ).map(mapTransferItem);

const selectShortage = async (db, transferId) =>
  (
    await db.all(
      'SELECT * FROM stock_transfer_shortage_lines WHERE transfer_id = ? ORDER BY item_id',
      transferId
    )
  ).map(mapShortageLine);

export const findTransferRow = async (db, transferId) => {
  if (isSeparatedSoaDb(db, 'StoreIdentityDB')) {
    const [row, storesMap] = await Promise.all([
      db.get('SELECT t.* FROM stock_transfers t WHERE t.id = ?', transferId),
      fetchInternalStoresMap(),
    ]);
    if (!row) return null;
    return {
      ...row,
      from_branch_name: row.from_branch_id ? storesMap.get(row.from_branch_id)?.name ?? null : null,
      to_branch_name: storesMap.get(row.to_branch_id)?.name ?? null,
    };
  }
  return db.get(
    `SELECT t.*, fb.name AS from_branch_name, tb.name AS to_branch_name
     FROM stock_transfers t
     LEFT JOIN branches fb ON fb.id = t.from_branch_id
     JOIN branches tb ON tb.id = t.to_branch_id
     WHERE t.id = ?`,
    transferId
  );
};

export const getTransfer = async (db, transferId) => {
  const row = await findTransferRow(db, transferId);
  if (!row) return null;
  return mapTransfer(
    row,
    await selectItems(db, transferId),
    await selectShortage(db, transferId)
  );
};

export const transferCodeExists = async (db, code) =>
  !!(await db.get('SELECT id FROM stock_transfers WHERE lower(code) = lower(?)', code));

/** Lọc theo chi nhánh (gửi hoặc nhận), loại phiếu, trạng thái. */
export const listTransfers = async (db, { branchId, type, status, direction, page, size } = {}) => {
  const where = [];
  const params = [];

  if (branchId) {
    if (direction === 'IN') {
      where.push('t.to_branch_id = ?');
      params.push(branchId);
    } else if (direction === 'OUT') {
      where.push('t.from_branch_id = ?');
      params.push(branchId);
    } else {
      where.push('(t.to_branch_id = ? OR t.from_branch_id = ?)');
      params.push(branchId, branchId);
    }
  }
  if (type) {
    where.push('t.type = ?');
    params.push(type);
  }
  if (status) {
    where.push('t.status = ?');
    params.push(status);
  }

  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

  const countRow = await db.get(
    `SELECT COUNT(*) AS total FROM stock_transfers t ${clause}`,
    ...params
  );
  const total = Number(countRow?.total ?? 0);

  const usePaging = page !== undefined && size !== undefined && Number.isInteger(Number(page)) && Number(page) > 0 && Number.isInteger(Number(size)) && Number(size) > 0;
  const p = usePaging ? Number(page) : null;
  const s = usePaging ? Math.min(Number(size), 100) : null;

  const separatedIdentity = isSeparatedSoaDb(db, 'StoreIdentityDB');
  let sql = separatedIdentity
    ? `SELECT t.* FROM stock_transfers t ${clause} ORDER BY t.created_at DESC, t.id DESC`
    : `SELECT t.*, fb.name AS from_branch_name, tb.name AS to_branch_name
     FROM stock_transfers t
     LEFT JOIN branches fb ON fb.id = t.from_branch_id
     JOIN branches tb ON tb.id = t.to_branch_id
     ${clause} ORDER BY t.created_at DESC, t.id DESC`;
  const pagingParams = [...params];
  if (usePaging) {
    const offset = (p - 1) * s;
    sql += ' OFFSET ? ROWS FETCH NEXT ? ROWS ONLY';
    pagingParams.push(offset, s);
  }
  const [rawRows, storesMap] = await Promise.all([
    db.all(sql, ...pagingParams),
    separatedIdentity ? fetchInternalStoresMap() : Promise.resolve(null),
  ]);
  const rows = separatedIdentity
    ? rawRows.map((row) => ({
        ...row,
        from_branch_name: row.from_branch_id ? storesMap.get(row.from_branch_id)?.name ?? null : null,
        to_branch_name: storesMap.get(row.to_branch_id)?.name ?? null,
      }))
    : rawRows;

  if (rows.length === 0) {
    return { rows: [], total };
  }

  const ids = rows.map((row) => row.id);
  const placeholders = ids.map(() => '?').join(', ');
  const [itemRows, shortageRows] = await Promise.all([
    db.all(`SELECT * FROM stock_transfer_items WHERE transfer_id IN (${placeholders}) ORDER BY id`, ...ids),
    db.all(`SELECT * FROM stock_transfer_shortage_lines WHERE transfer_id IN (${placeholders}) ORDER BY item_id`, ...ids),
  ]);
  const mapped = rows.map((row) => mapTransfer(
    row,
    itemRows.filter((item) => item.transfer_id === row.id).map(mapTransferItem),
    shortageRows.filter((line) => line.transfer_id === row.id).map(mapShortageLine)
  ));
  return { rows: mapped, total };
};

export const insertTransfer = async (db, note) => {
  await db.run(
    `INSERT INTO stock_transfers (id, code, type, status, from_branch_id, to_branch_id,
       created_by_name, handler_name, receiver_name, handled_by_name, note,
       shortage_note, shortage_reported_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    note.id,
    note.code,
    note.type,
    note.status,
    note.fromBranchId ?? null,
    note.toBranchId,
    note.createdByName,
    note.handlerName ?? null,
    note.receiverName ?? null,
    note.handledByName ?? null,
    note.note ?? null,
    note.shortageNote ?? null,
    note.shortageReportedAt ?? null,
    note.createdAt
  );

  for (const item of note.items) {
    await db.run(
      `INSERT INTO stock_transfer_items
         (transfer_id, item_id, item_name, quantity, unit, import_price, expiry_date)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      note.id,
      item.itemId,
      item.itemName,
      item.quantity,
      item.unit,
      item.importPrice ?? null,
      item.expiryDate ?? null
    );
  }

  return getTransfer(db, note.id);
};

/** Ghi lại toàn bộ dòng hàng của phiếu (dùng khi sửa phiếu nhập). */
export const replaceTransferItems = async (db, transferId, items) => {
  await db.run('DELETE FROM dbo.stock_transfer_items WHERE transfer_id = ?', transferId);
  for (const item of items) {
    await db.run(
      `INSERT INTO dbo.stock_transfer_items
         (transfer_id, item_id, item_name, quantity, unit, import_price, expiry_date)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      transferId,
      item.itemId,
      item.itemName,
      item.quantity,
      item.unit,
      item.importPrice ?? null,
      item.expiryDate ?? null
    );
  }
};

const TRANSFER_COLUMNS = {
  status: 'status',
  fromBranchId: 'from_branch_id',
  toBranchId: 'to_branch_id',
  handlerName: 'handler_name',
  receiverName: 'receiver_name',
  handledByName: 'handled_by_name',
  note: 'note',
  shortageNote: 'shortage_note',
  shortageReportedAt: 'shortage_reported_at',
  rejectReason: 'reject_reason',
};

export const updateTransfer = async (db, transferId, patch) => {
  const sets = [];
  const params = [];
  for (const [key, column] of Object.entries(TRANSFER_COLUMNS)) {
    if (Object.prototype.hasOwnProperty.call(patch, key)) {
      sets.push(`${column} = ?`);
      params.push(patch[key] ?? null);
    }
  }
  if (sets.length === 0) return;
  params.push(transferId);
  await db.run(`UPDATE stock_transfers SET ${sets.join(', ')} WHERE id = ?`, ...params);
};

export const replaceShortageLines = async (db, transferId, lines) => {
  await db.run('DELETE FROM stock_transfer_shortage_lines WHERE transfer_id = ?', transferId);
  for (const line of lines) {
    await db.run(
      `INSERT INTO stock_transfer_shortage_lines (transfer_id, item_id, item_name, unit,
         expected_quantity, missing_quantity, received_quantity)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      transferId,
      line.itemId,
      line.itemName,
      line.unit,
      line.expectedQuantity,
      line.missingQuantity,
      line.receivedQuantity
    );
  }
};
