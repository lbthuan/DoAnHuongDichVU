/**
 * Service phiếu kho:
 * TRANSFER (M12): PENDING → APPROVED (duyệt, trừ kho nguồn) → RECEIVED (nhận, cộng kho đích);
 * hoặc PENDING → REJECTED (từ chối kèm lý do, không trừ kho).
 * Chỉ phiếu đúng trạng thái mới xử lý được; xử lý lại → 409.
 */
import crypto from 'node:crypto';
import { withTransaction } from '../db/connection.mjs';
import {
  assertCanWrite,
  canAccessBranch,
  effectiveBranchId,
  isSystemAdmin,
} from '../middleware/auth.mjs';
import { AppError, badRequest, forbidden, notFound } from '../utils/errors.mjs';
import {
  addStock,
  findBranch,
  findInventoryAnyById,
  findInventoryById,
  findInventoryBySku,
  findProductByName,
  subtractStock,
} from '../repositories/catalog.repository.mjs';
import {
  getTransfer,
  insertTransfer,
  listTransfers,
  replaceShortageLines,
  transferCodeExists,
  updateTransfer,
} from '../repositories/transfers.repository.mjs';
import { newId } from '../utils/ids.mjs';
import { notifyBranchMembers } from '../repositories/notifications.repository.mjs';
import { addInventoryLot, transferInventoryLots } from '../repositories/expiredDisposals.repository.mjs';
import {
  fetchInternalProductsMap,
  findProductInMap,
  isSeparatedSoaDb,
} from '../v1/crossServiceLookup.mjs';

const asText = (value) => (typeof value === 'string' ? value.trim() : '');
const asInt = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.floor(number) : Number.NaN;
};

const dispatchTransferNotification = async (db, branchIds, notification) => {
  try {
    await notifyBranchMembers(db, branchIds, notification);
  } catch (error) {
    console.warn(`[transfers] Không gửi được thông báo (${notification.eventKey}):`, error.message);
  }
};

export const list = async (db, auth, query) => {
  const page = query.page !== undefined ? Number.parseInt(query.page, 10) : undefined;
  const size = query.size !== undefined ? Number.parseInt(query.size, 10) : undefined;
  const usePaging = Number.isInteger(page) && page > 0 && Number.isInteger(size) && size > 0;

  const { rows, total } = await listTransfers(db, {
    branchId: effectiveBranchId(auth, query.branchId),
    type: asText(query.type) || null,
    status: asText(query.status) || null,
    direction: asText(query.direction) || null,
    page: usePaging ? page : undefined,
    size: usePaging ? size : undefined,
  });
  // Giá nhập của từng lần nhập không phải dữ liệu mật: mọi tài khoản đều xem được.
  const meta = { total };
  if (usePaging) {
    meta.page = page;
    meta.size = size;
    meta.totalPages = Math.max(1, Math.ceil(total / size));
  }
  return { data: rows, meta };
};

/** Chi tiết một phiếu chuyển kho: Admin hoặc chi nhánh gửi/nhận. */
export const getById = async (db, auth, transferId) => {
  const note = await getTransfer(db, transferId);
  if (!note) throw notFound('Không tìm thấy phiếu kho.');
  if (
    !isSystemAdmin(auth) &&
    !canAccessBranch(auth, note.fromBranchId) &&
    !canAccessBranch(auth, note.toBranchId)
  ) {
    throw forbidden('Bạn không có quyền xem phiếu này.');
  }
  return { data: note };
};

export const create = async (db, auth, body) => {
  const type = asText(body.type).toUpperCase();
  if (type && type !== 'TRANSFER') {
    throw badRequest(
      'Chỉ tạo được phiếu chuyển kho (TRANSFER) tại endpoint này. Phiếu nhập dùng /api/v1/inventories/imports.',
      { type: 'Chỉ nhận TRANSFER' }
    );
  }

  const code = asText(body.code);
  if (!code) throw badRequest('Thiếu mã phiếu chuyển.', { code: 'Bắt buộc' });
  if (await transferCodeExists(db, code)) {
    throw new AppError(409, 'CODE_ALREADY_EXISTS', 'Mã phiếu này đã tồn tại, vui lòng tạo mã khác.');
  }

  const fromBranchId = asText(body.fromBranchId);
  const toBranchId = asText(body.toBranchId);
  if (!fromBranchId || !toBranchId) {
    throw badRequest('Thiếu chi nhánh gửi hoặc chi nhánh nhận.');
  }
  if (fromBranchId === toBranchId) {
    throw badRequest('Chi nhánh gửi và chi nhánh nhận phải khác nhau.');
  }
  const fromBranch = await assertCanWrite(db, auth, fromBranchId);
  // Chi nhánh nhận có thể là bất kỳ chi nhánh nào: phiếu chỉ được cộng tồn kho
  // sau khi chính chi nhánh nhận xác nhận, nên không đòi quyền ghi ở đích.
  const toBranch = await findBranch(db, toBranchId);
  if (!toBranch) {
    throw badRequest('Chi nhánh nhận không tồn tại.', { toBranchId: 'Không hợp lệ' });
  }

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) {
    throw badRequest('Phiếu chuyển phải có ít nhất một mặt hàng.', { items: 'Không được rỗng' });
  }

  const items = [];
  for (const [index, raw] of rawItems.entries()) {
    const itemId = asText(raw?.itemId);
    const row = await findInventoryById(db, fromBranchId, itemId);
    if (!row) {
      throw new AppError(
        400,
        'INVALID_ITEM',
        `Mặt hàng ở dòng ${index + 1} không thuộc kho chi nhánh gửi.`,
        { [`items.${index}.itemId`]: 'Không thuộc chi nhánh gửi' }
      );
    }
    const quantity = asInt(raw?.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw badRequest('Số lượng chuyển phải lớn hơn 0.', {
        [`items.${index}.quantity`]: 'Phải > 0',
      });
    }
    if (quantity > row.currentStock) {
      throw new AppError(
        409,
        'INSUFFICIENT_STOCK',
        `"${row.name}" chỉ còn ${row.currentStock} ${row.unit} trong kho.`,
        { [`items.${index}.quantity`]: `Tối đa ${row.currentStock}` }
      );
    }
    items.push({ itemId: row.id, itemName: row.name, quantity, unit: row.unit });
  }

  const result = await withTransaction(async (tx) => {
    const note = await insertTransfer(tx, {
      id: newId('t'),
      code,
      type: 'TRANSFER',
      // Server luôn ép PENDING, bỏ qua status client gửi.
      status: 'PENDING',
      fromBranchId,
      toBranchId,
      createdAt: new Date(),
      createdByName: auth.name,
      handlerName: asText(body.handlerName) || null,
      receiverName: asText(body.receiverName) || null,
      handledByName: null,
      items,
      note: asText(body.note) || null,
      shortageItems: [],
    });

    console.log(`   ↳ tạo phiếu ${code}: ${fromBranchId} → ${toBranchId} (PENDING)`);
    return { data: note, message: `Đã tạo phiếu chuyển ${code}` };
  });

  await dispatchTransferNotification(db, [fromBranchId, toBranchId], {
    type: 'STOCK_TRANSFER',
    title: 'Phiếu chuyển kho mới',
    message: `Phiếu ${code} được chuyển từ ${fromBranch.name} đến ${toBranch.name}, đang chờ nhận.`,
    targetPath: '/(tabs)/inventory?tab=transfers',
    entityType: 'STOCK_TRANSFER',
    entityId: result.data.id,
    eventKey: 'CREATED',
  });

  return result;
};

/** Tìm thông tin sản phẩm của một dòng phiếu, chịu được id dòng đã đổi. */
const productOfLine = async (tx, line) => {
  const row = await findInventoryAnyById(tx, line.itemId);
  if (row) return { sku: row.sku, name: row.name, unit: row.unit };
  const product = await findProductByName(tx, line.itemName);
  if (product) return { sku: product.sku, name: product.name, unit: product.unit };
  throw new AppError(400, 'INVALID_ITEM', `Mặt hàng "${line.itemName}" không còn trong danh mục.`);
};

/**
 * Cộng hàng vào chi nhánh nhận, trừ hàng nguồn (chỉ TRANSFER). `receivedOf`
 * cho biết số thực nhận từng dòng (mặc định = số trên phiếu).
 */
const applyStock = async (tx, note, receivedOf = () => null, moves = []) => {
  for (const line of note.items) {
    const product = await productOfLine(tx, line);
    const received = receivedOf(line) ?? line.quantity;

    if (note.type === 'TRANSFER' && note.fromBranchId && note.fromBranchId !== note.toBranchId) {
      const lotsMoved = await transferInventoryLots(tx, {
        fromBranchId: note.fromBranchId,
        toBranchId: note.toBranchId,
        sku: product.sku,
        quantity: line.quantity,
        receivedQuantity: received,
        transferId: note.id,
      });
      if (!lotsMoved) {
        throw new AppError(409, 'INVENTORY_LOTS_OUT_OF_SYNC', `Không thể xác định đủ lô tồn cho ${product.name}; vui lòng kiểm tra lại số dư kho.`);
      }
    }

    const destination = await addStock(tx, {
      branchId: note.toBranchId,
      sku: product.sku,
      quantity: received,
    });
    if (received > 0 && note.type !== 'TRANSFER') {
      await addInventoryLot(tx, {
        branchId: note.toBranchId,
        sku: product.sku,
        sourceTransferId: note.id,
        quantity: received,
        expiryDate: line.expiryDate ?? null,
      });
    }
    moves.push(`${destination.branchId}/${destination.sku} +${received}`);

    if (note.type === 'TRANSFER' && note.fromBranchId && note.fromBranchId !== note.toBranchId) {
      const source =
        (await findInventoryAnyById(tx, line.itemId)) ??
        (await findInventoryBySku(tx, note.fromBranchId, product.sku));
      if (source) {
        const result = await subtractStock(tx, source.id, line.quantity);
        if (result.changes !== 1) {
          throw new AppError(409, 'INSUFFICIENT_STOCK', `Tồn kho ${source.name} đã thay đổi; không đủ hàng để xử lý phiếu.`);
        }
        moves.push(`${source.branchId}/${source.sku} -${line.quantity}`);
      }
    }
  }
  return moves;
};

const ensurePending = (note) => {
  if (!note) throw notFound('Không tìm thấy phiếu kho.');
  if (note.status !== 'PENDING') {
    throw new AppError(409, 'TRANSFER_ALREADY_PROCESSED', 'Phiếu kho này đã được xử lý.');
  }
};

const ensureTransferType = (note) => {
  if (note.type !== 'TRANSFER') {
    throw badRequest('Chỉ duyệt / từ chối được phiếu chuyển kho (TRANSFER).');
  }
};

/** M12: duyệt phiếu — trừ tồn kho chi nhánh gửi, không đủ hàng thì báo 409. */
const deductSourceStock = async (tx, note) => {
  const moves = [];
  for (const line of note.items) {
    const product = await productOfLine(tx, line);
    const source =
      (await findInventoryAnyById(tx, line.itemId)) ??
      (await findInventoryBySku(tx, note.fromBranchId, product.sku));
    if (!source) {
      throw new AppError(
        409,
        'INSUFFICIENT_STOCK',
        `Không tìm thấy tồn kho chi nhánh gửi cho ${product.name}.`
      );
    }
    const result = await subtractStock(tx, source.id, line.quantity);
    if (result.changes !== 1) {
      throw new AppError(
        409,
        'INSUFFICIENT_STOCK',
        `Tồn kho ${source.name} không đủ để duyệt phiếu (cần ${line.quantity}).`
      );
    }
    moves.push(`${source.branchId}/${source.sku} -${line.quantity}`);
  }
  return moves;
};

/** M12: nhận hàng sau khi duyệt — chuyển lô và cộng tồn kho chi nhánh nhận. */
const addDestinationStock = async (tx, note) => {
  const moves = [];
  for (const line of note.items) {
    const product = await productOfLine(tx, line);
    const lotsMoved = await transferInventoryLots(tx, {
      fromBranchId: note.fromBranchId,
      toBranchId: note.toBranchId,
      sku: product.sku,
      quantity: line.quantity,
      receivedQuantity: line.quantity,
      transferId: note.id,
    });
    if (!lotsMoved) {
      throw new AppError(
        409,
        'INVENTORY_LOTS_OUT_OF_SYNC',
        `Không thể xác định đủ lô tồn cho ${product.name}; vui lòng kiểm tra lại số dư kho.`
      );
    }
    const destination = await addStock(tx, {
      branchId: note.toBranchId,
      sku: product.sku,
      quantity: line.quantity,
    });
    moves.push(`${destination.branchId}/${destination.sku} +${line.quantity}`);
  }
  return moves;
};

/** M12: duyệt phiếu PENDING → APPROVED (chi nhánh gửi hoặc Admin). */
export const approve = async (db, auth, transferId, options = {}) => {
  const runTx = options.runTx ?? withTransaction;
  const result = await runTx(async (tx) => {
    const note = await getTransfer(tx, transferId);
    if (!note) throw notFound('Không tìm thấy phiếu kho.');
    ensureTransferType(note);
    ensurePending(note);
    if (!canAccessBranch(auth, note.fromBranchId)) {
      throw forbidden('Chỉ chi nhánh gửi hoặc Admin được duyệt phiếu này.');
    }

    const moves = await deductSourceStock(tx, note);
    await updateTransfer(tx, note.id, { status: 'APPROVED', handledByName: auth.name });

    console.log(`   ↳ duyệt ${note.code}: ${moves.join(', ')}`);
    return {
      data: await getTransfer(tx, note.id),
      message: 'Đã duyệt phiếu chuyển kho và trừ kho chi nhánh gửi',
    };
  });

  const note = result.data;
  await dispatchTransferNotification(db, [note.fromBranchId, note.toBranchId], {
    type: 'STOCK_TRANSFER',
    title: 'Phiếu chuyển kho đã được duyệt',
    message: `Phiếu ${note.code} đã được duyệt và trừ kho tại ${note.fromBranchName ?? note.fromBranchId}, chờ ${note.toBranchName ?? note.toBranchId} nhận hàng.`,
    targetPath: '/(tabs)/inventory?tab=transfers',
    entityType: 'STOCK_TRANSFER',
    entityId: note.id,
    eventKey: 'APPROVED',
  });

  return result;
};

/** M12: từ chối phiếu PENDING → REJECTED kèm lý do, không trừ kho. */
export const reject = async (db, auth, transferId, body = {}, options = {}) => {
  const runTx = options.runTx ?? withTransaction;
  const result = await runTx(async (tx) => {
    const note = await getTransfer(tx, transferId);
    if (!note) throw notFound('Không tìm thấy phiếu kho.');
    ensureTransferType(note);
    ensurePending(note);
    if (!canAccessBranch(auth, note.fromBranchId)) {
      throw forbidden('Chỉ chi nhánh gửi hoặc Admin được từ chối phiếu này.');
    }

    const reason = asText(body?.reason ?? body?.rejectReason).slice(0, 300);
    if (!reason) {
      throw badRequest('Vui lòng nhập lý do từ chối.', { reason: 'Bắt buộc' });
    }

    await updateTransfer(tx, note.id, {
      status: 'REJECTED',
      handledByName: auth.name,
      rejectReason: reason,
    });

    console.log(`   ↳ từ chối ${note.code}: ${reason}`);
    return {
      data: await getTransfer(tx, note.id),
      message: 'Đã từ chối phiếu chuyển kho',
    };
  });

  const note = result.data;
  await dispatchTransferNotification(db, [note.fromBranchId, note.toBranchId], {
    type: 'STOCK_TRANSFER',
    title: 'Phiếu chuyển kho bị từ chối',
    message: `Phiếu ${note.code} đã bị từ chối. Lý do: ${note.rejectReason}`,
    targetPath: '/(tabs)/inventory?tab=transfers',
    entityType: 'STOCK_TRANSFER',
    entityId: note.id,
    eventKey: 'REJECTED',
  });

  return result;
};

/** M12: nhận hàng — chỉ nhận phiếu đã duyệt (APPROVED), cộng kho chi nhánh nhận. */
export const receive = async (db, auth, transferId, options = {}) => {
  const runTx = options.runTx ?? withTransaction;
  const result = await runTx(async (tx) => {
    const note = await getTransfer(tx, transferId);
    if (!note) throw notFound('Không tìm thấy phiếu kho.');
    if (note.status === 'PENDING') {
      throw new AppError(
        409,
        'TRANSFER_NOT_APPROVED',
        'Phiếu chuyển kho chưa được duyệt.'
      );
    }
    if (note.status !== 'APPROVED') {
      throw new AppError(409, 'TRANSFER_ALREADY_PROCESSED', 'Phiếu kho này đã được xử lý.');
    }
    if (!canAccessBranch(auth, note.toBranchId)) {
      throw forbidden('Chỉ chi nhánh nhận hàng được xác nhận phiếu này.');
    }

    const moves = await addDestinationStock(tx, note);
    await updateTransfer(tx, note.id, { status: 'RECEIVED', handledByName: auth.name });

    console.log(`   ↳ nhận ${note.code}: ${moves.join(', ')}`);
    return {
      data: await getTransfer(tx, note.id),
      message: 'Đã xác nhận nhận hàng và cập nhật tồn kho',
    };
  });

  const note = result.data;
  await dispatchTransferNotification(db, [note.fromBranchId, note.toBranchId], {
    type: 'STOCK_TRANSFER',
    title: 'Phiếu chuyển kho đã nhận',
    message: `Phiếu ${note.code} đã được xác nhận nhận hàng tại ${note.toBranchName ?? note.toBranchId}.`,
    targetPath: '/(tabs)/inventory?tab=transfers',
    entityType: 'STOCK_TRANSFER',
    entityId: note.id,
    eventKey: 'RECEIVED',
  });

  return result;
};

/**
 * Chuẩn hoá báo thiếu: chỉ nhận mặt hàng thuộc phiếu, số thiếu 0…quantity,
 * và phải có ít nhất một dòng thiếu > 0.
 */
const normalizeShortage = (note, input) => {
  if (!Array.isArray(input)) {
    throw badRequest('Danh sách hàng thiếu không hợp lệ.', { shortageItems: 'Phải là mảng.' });
  }

  for (const entry of input) {
    const item = note.items.find((line) => line.itemId === entry?.itemId);
    if (!item) {
      throw new AppError(400, 'INVALID_ITEM', 'Có mặt hàng không thuộc phiếu kho này.');
    }
    const missing = Number(entry?.missingQuantity ?? 0);
    if (!Number.isFinite(missing) || missing < 0) {
      throw badRequest('Số lượng thiếu không hợp lệ.');
    }
    if (Math.floor(missing) > item.quantity) {
      throw badRequest(`Số lượng thiếu vượt quá số trên phiếu (${item.quantity}).`);
    }
  }

  const lines = note.items.map((item) => {
    const raw = input.find((entry) => entry?.itemId === item.itemId)?.missingQuantity ?? 0;
    const missing = Math.min(Math.max(Math.floor(Number(raw) || 0), 0), item.quantity);
    return {
      itemId: item.itemId,
      itemName: item.itemName,
      unit: item.unit,
      expectedQuantity: item.quantity,
      missingQuantity: missing,
      receivedQuantity: item.quantity - missing,
    };
  });

  if (lines.every((line) => line.missingQuantity === 0)) {
    throw badRequest('Chưa nhập số lượng thiếu cho mặt hàng nào.');
  }
  return lines;
};

export const reportShortage = async (db, auth, transferId, body) => {
  const result = await withTransaction(async (tx) => {
    const note = await getTransfer(tx, transferId);
    ensurePending(note);
    if (!canAccessBranch(auth, note.toBranchId)) {
      throw forbidden('Chỉ chi nhánh nhận hàng được báo thiếu phiếu này.');
    }

    const lines = normalizeShortage(note, body.shortageItems);
    const receivedByItem = new Map(lines.map((line) => [line.itemId, line.receivedQuantity]));
    const moves = await applyStock(tx, note, (line) => receivedByItem.get(line.itemId));

    await replaceShortageLines(tx, note.id, lines);
    await updateTransfer(tx, note.id, {
      status: 'SHORTAGE',
      handledByName: auth.name,
      shortageNote: asText(body.shortageNote).slice(0, 500) || null,
      shortageReportedAt: new Date(),
    });

    console.log(`   ↳ báo thiếu ${note.code}: ${moves.join(', ')}`);
    return { data: await getTransfer(tx, note.id), message: 'Đã gửi báo thiếu hàng tới chi nhánh gửi' };
  });

  const note = result.data;
  await dispatchTransferNotification(db, [note.fromBranchId, note.toBranchId], {
    type: 'STOCK_TRANSFER',
    title: 'Phiếu chuyển kho báo thiếu',
    message: `Phiếu ${note.code} báo thiếu khi nhận tại ${note.toBranchName ?? note.toBranchId}.`,
    targetPath: '/(tabs)/inventory?tab=transfers',
    entityType: 'STOCK_TRANSFER',
    entityId: note.id,
    eventKey: 'SHORTAGE',
  });

  return result;
};

const parseExpiryDate = (value) => {
  const raw = asText(value);
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw badRequest('Hạn sử dụng không hợp lệ. Định dạng đúng: YYYY-MM-DD.', {
      expiryDate: 'Định dạng đúng: YYYY-MM-DD',
    });
  }
  const date = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    throw badRequest('Hạn sử dụng không hợp lệ. Định dạng đúng: YYYY-MM-DD.', {
      expiryDate: 'Định dạng đúng: YYYY-MM-DD',
    });
  }
  return date;
};

export const makeImportCode = () =>
  `PN-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
export const makeTransferCode = () =>
  `CK-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

/** V1: tạo phiếu chuyển kho (PENDING) với payload đơn giản. */
export const createTransferV1 = async (db, auth, body = {}) => {
  const fromBranchId = asText(body.fromStoreId) || asText(body.fromBranchId) || asText(auth.storeId) || effectiveBranchId(auth, null);
  const toBranchId = asText(body.toStoreId) || asText(body.toBranchId);
  if (!fromBranchId || !toBranchId) {
    throw badRequest('Thiếu chi nhánh gửi hoặc chi nhánh nhận.');
  }
  if (fromBranchId === toBranchId) {
    throw badRequest('Chi nhánh gửi và chi nhánh nhận phải khác nhau.');
  }
  const fromBranch = await assertCanWrite(db, auth, fromBranchId);
  const toBranch = await findBranch(db, toBranchId);
  if (!toBranch) {
    throw badRequest('Chi nhánh nhận không tồn tại.', { toBranchId: 'Không hợp lệ' });
  }

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) {
    throw badRequest('Phiếu chuyển phải có ít nhất một mặt hàng.', { items: 'Không được rỗng' });
  }

  const items = [];
  for (const [index, raw] of rawItems.entries()) {
    const key = asText(raw?.productId || raw?.sku || raw?.itemId);
    let row = null;
    if (key) {
      row = await findInventoryById(db, fromBranchId, key);
      if (!row) row = await findInventoryBySku(db, fromBranchId, key);
    }
    if (!row) {
      throw new AppError(400, 'INVALID_ITEM', `Mặt hàng ở dòng ${index + 1} không thuộc kho chi nhánh gửi.`, { [`items.${index}.productId`]: 'Không hợp lệ' });
    }
    const quantity = asInt(raw?.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw badRequest('Số lượng chuyển phải lớn hơn 0.', { [`items.${index}.quantity`]: 'Phải > 0' });
    }
    if (quantity > row.currentStock) {
      throw new AppError(400, 'INSUFFICIENT_STOCK', `"${row.name}" chỉ còn ${row.currentStock} ${row.unit} trong kho.`, { [`items.${index}.quantity`]: `Tối đa ${row.currentStock}` });
    }
    items.push({ itemId: row.id, itemName: row.name, quantity, unit: row.unit });
  }

  let code = asText(body.code) || makeTransferCode();
  if (await transferCodeExists(db, code)) {
    code = `${code}-${Date.now().toString().slice(-4)}`;
  }

  return withTransaction(async (tx) => {
    const note = await insertTransfer(tx, {
      id: newId('t'),
      code,
      type: 'TRANSFER',
      status: 'PENDING',
      fromBranchId,
      toBranchId,
      createdAt: new Date(),
      createdByName: auth.name,
      handlerName: asText(body.handlerName) || null,
      receiverName: asText(body.receiverName) || null,
      handledByName: null,
      items,
      note: asText(body.note) || null,
      shortageItems: [],
    });
    return { data: note, status: 201, message: `Đã tạo phiếu chuyển ${code}` };
  });
};

/** V1: tạo phiếu nhập PENDING (chưa cộng tồn kho). */
export const createImportV1 = async (db, auth, body = {}, options = {}) => {
  const runTx = options.runTx ?? withTransaction;
  const storeId = asText(body.storeId) || asText(body.branchId) || null;
  const toBranchId = effectiveBranchId(auth, storeId);
  if (!toBranchId) {
    throw badRequest('Thiếu storeId (chi nhánh nhận hàng).', { storeId: 'Bắt buộc' });
  }
  const toBranch = await assertCanWrite(db, auth, toBranchId);

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) {
    throw badRequest('Phiếu nhập phải có ít nhất một mặt hàng.', { items: 'Không được rỗng' });
  }

  const productsMap = isSeparatedSoaDb(db, 'StoreCatalogDB')
    ? await fetchInternalProductsMap()
    : null;

  const items = [];
  for (const [index, raw] of rawItems.entries()) {
    const sku = asText(raw?.productId || raw?.sku || raw?.itemId);
    if (!sku) {
      throw badRequest('Thiếu mã sản phẩm.', { [`items.${index}.productId`]: 'Bắt buộc' });
    }
    let row = productsMap
      ? findProductInMap(productsMap, sku)
      : await db.get('SELECT sku, name, unit FROM products WHERE LOWER(sku) = LOWER(?)', sku);
    if (!row) {
      // Try by inventory id in store
      const inv = await findInventoryById(db, toBranchId, sku);
      if (inv) row = { sku: inv.sku, name: inv.name, unit: inv.unit };
    }
    if (!row) {
      throw new AppError(400, 'INVALID_ITEM', `Mặt hàng ở dòng ${index + 1} không tồn tại.`, { [`items.${index}.productId`]: 'Không hợp lệ' });
    }
    const quantity = asInt(raw?.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw badRequest('Số lượng nhập phải lớn hơn 0.', { [`items.${index}.quantity`]: 'Phải > 0' });
    }
    const unitCost = raw?.unitCost !== undefined && raw?.unitCost !== null ? Number(raw.unitCost) : null;
    items.push({
      itemId: row.sku,
      itemName: row.name,
      quantity,
      unit: row.unit,
      unitCost: Number.isFinite(unitCost) && unitCost >= 0 ? Math.floor(unitCost) : null,
      expiryDate: parseExpiryDate(raw?.expiryDate),
    });
  }

  let code = asText(body.code) || makeImportCode();
  if (await transferCodeExists(db, code)) {
    code = `${code}-${Date.now().toString().slice(-4)}`;
  }

  return runTx(async (tx) => {
    const note = await insertTransfer(tx, {
      id: newId('t'),
      code,
      type: 'IMPORT',
      status: 'PENDING',
      fromBranchId: null,
      toBranchId,
      createdAt: new Date(),
      createdByName: auth.name,
      handlerName: asText(body.handlerName) || null,
      receiverName: asText(body.receiverName) || null,
      handledByName: null,
      items,
      note: asText(body.note) || null,
      shortageItems: [],
    });
    return { data: note, status: 201, message: `Đã tạo phiếu nhập ${code} (chờ xác nhận)` };
  });
};

/** V1: xác nhận phiếu nhập PENDING -> RECEIVED, cộng tồn kho. */
export const confirmImportV1 = async (db, auth, importId, options = {}) => {
  const runTx = options.runTx ?? withTransaction;
  return runTx(async (tx) => {
    const note = await getTransfer(tx, importId);
    if (!note) throw notFound('Không tìm thấy phiếu nhập.');
    if (note.type !== 'IMPORT') throw notFound('Không tìm thấy phiếu nhập.');
    if (!canAccessBranch(auth, note.toBranchId)) {
      throw forbidden('Bạn chỉ xác nhận được phiếu nhập của chi nhánh mình.');
    }
    if (note.status === 'RECEIVED') {
      throw new AppError(409, 'IMPORT_ALREADY_CONFIRMED', 'Phiếu nhập đã được xác nhận.');
    }
    if (note.status !== 'PENDING') {
      throw new AppError(409, 'IMPORT_NOT_PENDING', 'Phiếu nhập không ở trạng thái chờ xác nhận.');
    }

    const moves = [];
    for (const line of note.items) {
      const product = await productOfLine(tx, line);
      const destination = await addStock(tx, {
        branchId: note.toBranchId,
        sku: product.sku,
        quantity: line.quantity,
      });
      await addInventoryLot(tx, {
        branchId: note.toBranchId,
        sku: product.sku,
        sourceTransferId: note.id,
        quantity: line.quantity,
        expiryDate: line.expiryDate ?? null,
      });
      moves.push(`${destination.branchId}/${destination.sku} +${line.quantity}`);
    }

    await updateTransfer(tx, note.id, { status: 'RECEIVED', handledByName: auth.name });
    console.log(`   ↳ confirm import ${note.code}: ${moves.join(', ')}`);
    return { data: await getTransfer(tx, note.id), message: 'Đã xác nhận phiếu nhập và cập nhật tồn kho' };
  });
};

export const cancel = async (db, auth, transferId) => {
  const result = await withTransaction(async (tx) => {
    const note = await getTransfer(tx, transferId);
    ensurePending(note);
    if (!canAccessBranch(auth, note.fromBranchId) && !canAccessBranch(auth, note.toBranchId)) {
      throw forbidden('Bạn không có quyền huỷ phiếu của chi nhánh khác.');
    }

    await updateTransfer(tx, note.id, { status: 'CANCELLED', handledByName: auth.name });
    return { data: await getTransfer(tx, note.id), message: 'Đã huỷ phiếu kho' };
  });

  const note = result.data;
  await dispatchTransferNotification(db, [note.fromBranchId, note.toBranchId], {
    type: 'STOCK_TRANSFER',
    title: 'Phiếu chuyển kho đã huỷ',
    message: `Phiếu ${note.code} đã bị huỷ.`,
    targetPath: '/(tabs)/inventory?tab=transfers',
    entityType: 'STOCK_TRANSFER',
    entityId: note.id,
    eventKey: 'CANCELLED',
  });

  return result;
};
