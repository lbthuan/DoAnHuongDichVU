import { withTransaction } from '../db/connection.mjs';
import { assertCanWrite, canAccessBranch, effectiveBranchId } from '../middleware/auth.mjs';
import { AppError, badRequest, notFound } from '../utils/errors.mjs';
import { findBranch, findInventoryBySku, subtractStock } from '../repositories/catalog.repository.mjs';
import {
  deleteDisposalDraft,
  listDisposalDrafts,
  saveDisposalDraft,
} from '../repositories/expiredDisposalDrafts.repository.mjs';
import { notifyBranchMembersAndAdmins } from '../repositories/notifications.repository.mjs';
import { vnTodayDateString } from '../db/rows.mjs';
import { newId } from '../utils/ids.mjs';
import {
  consumeInventoryLot,
  decrementInventoryLot,
  findExpiredDisposal,
  findExpiryLot,
  insertDisposalEvidence,
  insertExpiredDisposal,
  isExpiryDatePastToday,
  listDisposalEvidence,
  listExpiredDisposals,
  listExpiryLots,
} from '../repositories/expiredDisposals.repository.mjs';

const asText = (value) => (typeof value === 'string' ? value.trim() : '');
const asInt = (value) => {
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : Number.NaN;
};
const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const validateEvidence = (input) => {
  if (!Array.isArray(input) || input.length < 1 || input.length > 5) {
    throw badRequest('Cần từ 1 đến 5 ảnh minh chứng.', { evidence: 'Từ 1 đến 5 ảnh' });
  }
  return input.map((file, index) => {
    const mimeType = asText(file?.mimeType).toLowerCase();
    const dataBase64 = asText(file?.dataBase64).replace(/^data:image\/(?:jpeg|png|webp);base64,/i, '');
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      throw badRequest('Ảnh chỉ được ở định dạng JPG, PNG hoặc WebP.', {
        [`evidence.${index}.mimeType`]: 'Định dạng không hỗ trợ',
      });
    }
    if (!dataBase64 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(dataBase64)) {
      throw badRequest('Dữ liệu ảnh minh chứng không hợp lệ.', {
        [`evidence.${index}.dataBase64`]: 'Base64 không hợp lệ',
      });
    }
    const bytes = Buffer.from(dataBase64, 'base64').byteLength;
    if (bytes < 1 || bytes > MAX_EVIDENCE_BYTES) {
      throw badRequest('Mỗi ảnh minh chứng tối đa 10 MB.', {
        [`evidence.${index}`]: 'Kích thước ảnh không hợp lệ',
      });
    }
    const header = Buffer.from(dataBase64, 'base64').subarray(0, 12);
    const validImageSignature = mimeType === 'image/jpeg'
      ? header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff
      : mimeType === 'image/png'
        ? header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
        : header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP';
    if (!validImageSignature) {
      throw badRequest('Nội dung ảnh không khớp định dạng đã khai báo.', {
        [`evidence.${index}.mimeType`]: 'Sai định dạng ảnh',
      });
    }
    const fileName = asText(file?.fileName || file?.name).replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200) || `evidence-${index + 1}`;
    return { fileName, mimeType, dataBase64 };
  });
};

export const expiryLots = async (db, auth, query) => {
  const branchId = effectiveBranchId(auth, query.branchId);
  const status = asText(query.status).toUpperCase() || 'ALL';
  if (!['ALL', 'EXPIRED', 'UPCOMING'].includes(status)) {
    throw badRequest('status phải là ALL, EXPIRED hoặc UPCOMING.');
  }
  return { data: await listExpiryLots(db, { branchId, sku: asText(query.sku) || null, status }) };
};

/**
 * Ghi nhận hủy hàng hết hạn theo số lượng. Không bắt buộc chọn lô: nếu có `lotId`
 * thì trừ đúng lô đó, không thì trừ dần các lô đang còn hàng (lô quá hạn trước,
 * rồi tới hạn gần nhất) để số lượng lô khớp với tồn kho. Không bao giờ để âm.
 */
export const create = async (db, auth, body) => {
  const branchId = asText(body.branchId);
  const sku = asText(body.sku);
  const lotId = asText(body.lotId);
  const quantity = asInt(body.quantity);
  if (!branchId || !sku) throw badRequest('Cần chọn chi nhánh và sản phẩm cần hủy.');
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw badRequest('Số lượng hủy phải là số nguyên lớn hơn 0.', { quantity: 'Phải lớn hơn 0' });
  }
  const evidence = validateEvidence(body.evidence);
  const note = asText(body.note).slice(0, 500) || null;

  const result = await withTransaction(async (tx) => {
    await assertCanWrite(tx, auth, branchId);
    const inventory = await findInventoryBySku(tx, branchId, sku);
    if (!inventory) throw notFound(`Không tìm thấy sản phẩm ${sku} trong kho chi nhánh.`);
    if (quantity > inventory.currentStock) {
      throw new AppError(
        409,
        'INSUFFICIENT_STOCK',
        `Tồn kho chỉ còn ${inventory.currentStock} ${inventory.unit}.`
      );
    }

    let lot = null;
    if (lotId) {
      lot = await findExpiryLot(tx, lotId);
      if (!lot || lot.branchId !== branchId) {
        throw notFound('Không tìm thấy lô hàng ở chi nhánh đã chọn.');
      }
      if (lot.sku !== sku) throw badRequest('Lô hàng không thuộc sản phẩm đã chọn.');
      if (!lot.expiryDate) {
        throw new AppError(409, 'LOT_EXPIRY_UNKNOWN', 'Lô hàng này chưa có ngày hết hạn được lưu.');
      }
      if (!(await isExpiryDatePastToday(tx, lot.expiryDate))) {
        throw new AppError(409, 'LOT_NOT_EXPIRED', 'Chỉ ghi nhận hủy lô đã hết hạn sử dụng.');
      }
      if (quantity > lot.remainingQuantity) {
        throw new AppError(409, 'INSUFFICIENT_LOT_STOCK', `Lô này chỉ còn ${lot.remainingQuantity} ${lot.unit}.`);
      }
      const lotUpdate = await decrementInventoryLot(tx, lot.id, quantity);
      if (lotUpdate.changes !== 1) {
        throw new AppError(409, 'LOT_STOCK_CHANGED', 'Số lượng lô vừa thay đổi; vui lòng tải lại và thử lại.');
      }
    } else {
      const today = vnTodayDateString();
      const lots = await listExpiryLots(tx, { branchId, sku, status: 'ALL' });
      const ordered = [...lots].sort((left, right) => {
        const leftExpired = left.expiryDate && left.expiryDate < today ? 0 : 1;
        const rightExpired = right.expiryDate && right.expiryDate < today ? 0 : 1;
        if (leftExpired !== rightExpired) return leftExpired - rightExpired;
        return (left.expiryDate ?? '9999-12-31').localeCompare(right.expiryDate ?? '9999-12-31');
      });
      let remaining = quantity;
      for (const current of ordered) {
        if (remaining <= 0) break;
        const take = Math.min(remaining, current.remainingQuantity);
        if (take <= 0) continue;
        const res = await consumeInventoryLot(tx, current.id, take);
        if (res.changes === 1) remaining -= take;
      }
      // Phần tồn không thuộc lô nào (tồn cũ) vẫn được trừ ở bước dưới.
    }

    const stockUpdate = await subtractStock(tx, inventory.id, quantity);
    if (stockUpdate.changes !== 1) {
      throw new AppError(409, 'INSUFFICIENT_STOCK', 'Tồn kho vừa thay đổi; vui lòng tải lại và thử lại.');
    }

    const branch = await findBranch(tx, branchId);
    const branchName = branch?.name ?? 'chi nhánh';
    const expiryDate = lot?.expiryDate ?? null;

    const id = newId('ed');
    const code = `HHH-${id.toUpperCase()}`;
    await insertExpiredDisposal(tx, {
      id, code, branchId, lotId: lot?.id ?? null, sku,
      productName: inventory.name, quantity, unit: inventory.unit, expiryDate, note,
      createdByUserId: auth.id, createdByName: auth.name,
    });
    await insertDisposalEvidence(tx, id, evidence);

    return {
      response: {
        data: {
          id, code, branchId, branchName, lotId: lot?.id ?? null, sku,
          productName: inventory.name, quantity, unit: inventory.unit,
          ...(expiryDate ? { expiryDate } : {}),
          reason: 'EXPIRED', ...(note ? { note } : {}), createdByUserId: auth.id,
          createdByName: auth.name, evidenceCount: evidence.length,
        },
        message: `Đã ghi nhận phiếu ${code}, trừ ${quantity} ${inventory.unit} khỏi tồn kho.`,
      },
      notification: {
        type: 'EXPIRED_DISPOSAL',
        title: 'Đã ghi nhận hủy hàng hết hạn',
        message: `${auth.name} đã hủy ${quantity} ${inventory.unit} ${inventory.name}${expiryDate ? ` (hạn ${expiryDate})` : ''} tại ${branchName}. Phiếu ${code}.`,
        targetPath: '/(tabs)/inventory',
        entityType: 'EXPIRED_DISPOSAL',
        entityId: id,
        idempotencyKey: `expired-disposal:${id}:CREATED`,
      },
    };
  });

  // Gửi thông báo sau khi transaction đã commit (best-effort, không rollback nghiệp vụ kho).
  try {
    await notifyBranchMembersAndAdmins(db, branchId, result.notification);
  } catch (error) {
    console.warn('[expired-disposals] Không gửi được thông báo hủy hàng:', error.message);
  }

  return result.response;
};

/** Nháp phiếu hủy hàng: lưu theo tài khoản, còn sau khi đăng xuất. */
export const listDrafts = async (db, auth) => ({ data: await listDisposalDrafts(db, auth.id) });

export const saveDraft = async (db, auth, draftId, body) => {
  const id = asText(draftId);
  if (!id) throw badRequest('Thiếu mã nháp phiếu hủy.', { id: 'Bắt buộc' });
  const branchId = asText(body.branchId);
  if (!branchId) throw badRequest('Thiếu chi nhánh hủy hàng.', { branchId: 'Bắt buộc' });
  await assertCanWrite(db, auth, branchId);
  const sku = asText(body.sku);
  if (!sku) throw badRequest('Thiếu sản phẩm cần hủy.', { sku: 'Bắt buộc' });
  const quantity = asInt(body.quantity);
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw badRequest('Số lượng nháp phải là số nguyên lớn hơn 0.', { quantity: 'Phải lớn hơn 0' });
  }

  const data = await saveDisposalDraft(db, {
    id,
    branchId,
    sku,
    createdByUserId: auth.id,
    payload: { quantity, note: asText(body.note).slice(0, 500) },
  });
  return { data, message: 'Đã lưu nháp hủy hàng' };
};

export const removeDraft = async (db, auth, draftId) => {
  const changes = await deleteDisposalDraft(db, asText(draftId), auth.id);
  if (changes === 0) throw notFound('Không tìm thấy nháp hủy hàng.');
  return { data: null, message: 'Đã xoá nháp hủy hàng' };
};

export const list = async (db, auth, query) => {
  const branchId = effectiveBranchId(auth, query.branchId);
  const requestedLimit = Number(query.limit ?? 50);
  const requestedOffset = Number(query.offset ?? 0);
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 100 ||
      !Number.isInteger(requestedOffset) || requestedOffset < 0) {
    throw badRequest('limit phải từ 1 đến 100 và offset phải từ 0 trở lên.');
  }
  return { data: await listExpiredDisposals(db, { branchId, limit: requestedLimit, offset: requestedOffset }) };
};

export const evidence = async (db, auth, disposalId) => {
  const disposal = await findExpiredDisposal(db, disposalId);
  if (!disposal) throw notFound('Không tìm thấy phiếu hủy hàng hết hạn.');
  if (!canAccessBranch(auth, disposal.branchId)) throw notFound('Không tìm thấy phiếu hủy hàng hết hạn.');
  return {
    data: (await listDisposalEvidence(db, disposalId)).map((file) => ({
      id: file.id,
      fileName: file.file_name,
      mimeType: file.mime_type,
      dataBase64: file.data_base64,
      createdAt: file.created_at,
    })),
  };
};
