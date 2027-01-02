/** Service tồn kho: danh sách, đổi giá bán, lập phiếu nhập từ nhà cung cấp. */
import { withTransaction } from '../db/connection.mjs';
import {
  assertCanWrite,
  effectiveBranchId,
  hasPermission,
} from '../middleware/auth.mjs';
import { AppError, badRequest, forbidden, notFound } from '../utils/errors.mjs';
import {
  addStock,
  createInventoryRow,
  findInventoryById,
  findProductByBarcode,
  findProductImageBySku,
  findProductStatusByBarcode,
  findProduct,
  insertProduct,
  listBranches,
  listInventory,
  subtractStock,
  updateProductCostPrice,
  updateProductDetails,
  updateProductPrice,
} from '../repositories/catalog.repository.mjs';
import {
  getTransfer,
  insertTransfer,
  replaceTransferItems,
  transferCodeExists,
  updateTransfer,
} from '../repositories/transfers.repository.mjs';
import { deleteDraftsByCode } from '../repositories/purchaseDrafts.repository.mjs';
import { findOrCreateCategory } from '../repositories/categories.repository.mjs';
import { newId } from '../utils/ids.mjs';
import { addInventoryLot, adjustReceiptLot } from '../repositories/expiredDisposals.repository.mjs';
import { notifyBranchMembers } from '../repositories/notifications.repository.mjs';

const asText = (value) => (typeof value === 'string' ? value.trim() : '');
const asInt = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.floor(number) : Number.NaN;
};

export const list = async (db, auth, query) => {
  const data = await listInventory(db, effectiveBranchId(auth, query.branchId));
  // Giá bán vẫn ẩn với tài khoản không có quyền giá; giá nhập thì mọi tài khoản xem được.
  if (await hasPermission(db, auth, 'pricing')) return { data };
  return {
    data: data.map(({ price, ...item }) => item),
  };
};

export const findByBarcode = async (db, _auth, barcode) => {
  if (typeof barcode !== 'string' || barcode.length === 0) {
    throw badRequest('Mã vạch không hợp lệ.');
  }
  const product = await findProductByBarcode(db, barcode);
  if (!product) return { data: null };
  const status = await findProductStatusByBarcode(db, barcode);
  if (status && status !== 'ACTIVE') {
    throw new AppError(
      409,
      'PRODUCT_INACTIVE',
      `Sản phẩm "${product.name}" đã ngừng kinh doanh, không thể bán.`
    );
  }
  return { data: product };
};

export const getProductImage = async (db, _auth, sku) => ({
  data: await findProductImageBySku(db, asText(sku)),
});

export const editProduct = async (db, auth, sku, body) => {
  if (!(await hasPermission(db, auth, 'products'))) {
    throw forbidden('Tài khoản không có quyền chỉnh sửa sản phẩm.');
  }
  const normalizedSku = asText(sku);
  const product = await findProduct(db, normalizedSku);
  if (!product) throw notFound(`Không tìm thấy sản phẩm có mã ${normalizedSku}.`);

  const name = asText(body?.name);
  const category = asText(body?.category);
  const unit = asText(body?.unit);
  const barcode = asText(body?.barcode);
  const capacityWeight = asText(body?.capacityWeight);
  const appearanceDescription = asText(body?.appearanceDescription);
  const minThreshold = Number(body?.minThreshold);
  if (!name || name.length > 160) {
    throw badRequest('Tên sản phẩm không hợp lệ.', { name: 'Bắt buộc, tối đa 160 ký tự' });
  }
  if (!category || category.length > 50) {
    throw badRequest('Danh mục không hợp lệ.', { category: 'Bắt buộc, tối đa 50 ký tự' });
  }
  if (!unit || unit.length > 20) {
    throw badRequest('Đơn vị không hợp lệ.', { unit: 'Bắt buộc, tối đa 20 ký tự' });
  }
  if (barcode.length > 50) throw badRequest('Mã vạch quá dài.', { barcode: 'Tối đa 50 ký tự' });
  if (capacityWeight.length > 80) {
    throw badRequest('Dung tích/khối lượng tối đa 80 ký tự.', { capacityWeight: 'Tối đa 80 ký tự' });
  }
  if (appearanceDescription.length > 300) {
    throw badRequest('Mô tả ngoại hình tối đa 300 ký tự.', { appearanceDescription: 'Tối đa 300 ký tự' });
  }
  if (!Number.isInteger(minThreshold) || minThreshold < 0 || minThreshold > 1_000_000) {
    throw badRequest('Ngưỡng tồn kho không hợp lệ.', { minThreshold: 'Nhập số nguyên từ 0 đến 1.000.000' });
  }

  if (barcode) {
    const duplicate = await db.get('SELECT sku FROM products WHERE barcode = ? AND sku <> ?', barcode, normalizedSku);
    if (duplicate) {
      throw new AppError(409, 'BARCODE_ALREADY_EXISTS', 'Mã vạch này đã được dùng cho sản phẩm khác.', {
        barcode: 'Mã vạch đã tồn tại',
      });
    }
  }

  const imageBase64 = typeof body?.imageBase64 === 'string' ? body.imageBase64 : '';
  const imageMimeType = typeof body?.imageMimeType === 'string' ? body.imageMimeType : '';
  if (imageBase64.length > 12_000_000) throw badRequest('Ảnh sản phẩm quá lớn.');
  if (imageBase64 && !['image/jpeg', 'image/png', 'image/webp'].includes(imageMimeType)) {
    throw badRequest('Định dạng ảnh chỉ hỗ trợ JPEG, PNG hoặc WebP.');
  }

  const categoryRow = await findOrCreateCategory(db, category);

  const changed = await updateProductDetails(db, normalizedSku, {
    name,
    category: categoryRow.name,
    categoryId: categoryRow.id,
    unit,
    barcode,
    capacityWeight,
    appearanceDescription,
    minThreshold,
    ...(imageBase64 ? { imageBase64, imageMimeType } : {}),
  });
  if (!changed) throw notFound(`Không tìm thấy sản phẩm có mã ${normalizedSku}.`);
  return { data: await findProduct(db, normalizedSku), message: 'Đã cập nhật thông tin sản phẩm.' };
};

/**
 * Đổi giá bán ở danh mục sản phẩm — mọi chi nhánh dùng chung giá này.
 * Admin and explicitly authorized Managers can update the shared catalog price.
 */
export const setPrice = async (db, auth, sku, body) => {
  if (!(await hasPermission(db, auth, 'pricing'))) {
    throw new AppError(403, 'FORBIDDEN', 'Chỉ Quản lý được Admin cấp quyền hoặc Admin mới được chỉnh giá.');
  }
  effectiveBranchId(auth, null);
  const price = Number(body.price);
  if (!Number.isFinite(price) || price < 0) {
    throw badRequest('Giá bán không hợp lệ.', { price: 'Phải là số >= 0' });
  }
  const product = await findProduct(db, sku);
  if (!product) throw notFound(`Không tìm thấy sản phẩm có mã ${sku}.`);

  const rounded = Math.round(price);
  const oldPrice = Number(product.price ?? 0);
  await updateProductPrice(db, sku, rounded);

  // Giá bán dùng chung cho mọi chi nhánh nên thông báo cho nhân viên tất cả
  // chi nhánh và Admin. Giá không đổi thì không tạo thông báo.
  if (rounded !== oldPrice) {
    const asMoney = (value) => `${Math.round(value).toLocaleString('vi-VN')}đ`;
    // Lỗi gửi thông báo không được làm hỏng nghiệp vụ đổi giá.
    try {
      const branches = await listBranches(db);
      await notifyBranchMembers(
        db,
        branches.map((branch) => branch.id),
        {
          type: 'PRICE_UPDATE',
          title: 'Giá bán đã cập nhật',
          message: `${product.name} (${sku}): ${asMoney(oldPrice)} → ${asMoney(rounded)}. Áp dụng toàn bộ chi nhánh.`,
          targetPath: '/price-adjust',
          entityType: 'PRODUCT',
          entityId: sku,
          eventKey: `price:${rounded}:${Date.now()}`,
        }
      );
    } catch (error) {
      console.warn('[catalog] Không gửi được thông báo đổi giá:', error.message);
    }
  }

  return {
    data: { sku, price: rounded },
    message: `Đã đồng bộ giá bán mới cho ${sku}`,
  };
};

/**
 * Phiếu nhập từ nhà cung cấp: tạo sản phẩm mới (nếu có), cộng tồn kho và lưu
 * phiếu IMPORT ở trạng thái RECEIVED — tất cả trong một transaction.
 */
export const purchaseReceipt = async (db, auth, body) => {
  const created = await withTransaction(async (tx) => {
    const code = asText(body.code);
    if (!code) throw badRequest('Thiếu mã phiếu nhập.', { code: 'Bắt buộc' });
    if (await transferCodeExists(tx, code)) {
      throw new AppError(
        409,
        'CODE_ALREADY_EXISTS',
        'Mã phiếu này đã tồn tại, vui lòng tạo mã khác.'
      );
    }

    const branchId = asText(body.branchId);
    if (!branchId) throw badRequest('Thiếu chi nhánh nhận hàng.', { branchId: 'Bắt buộc' });
    await assertCanWrite(tx, auth, branchId);

    const rawLines = Array.isArray(body.lines) ? body.lines : [];
    if (rawLines.length === 0) {
      throw badRequest('Phiếu nhập phải có ít nhất một mặt hàng.', { lines: 'Không được rỗng' });
    }

    const branches = await listBranches(tx);
    const rawProducts = Array.isArray(body.newProducts) ? body.newProducts : [];
    // Tạo sản phẩm mới khi nhập hàng chỉ cần quyền nhập hàng; giá bán do hệ thống tính.
    if (rawProducts.length > 0 && !(await hasPermission(tx, auth, 'import'))) {
      throw forbidden('Cần quyền nhập hàng để tạo sản phẩm mới.');
    }

    const newProducts = [];
    for (const [index, raw] of rawProducts.entries()) {
      const sku = asText(raw?.sku);
      const name = asText(raw?.name);
      if (!sku || !name) {
        throw badRequest('Sản phẩm mới cần có mã SKU và tên.', {
          [`newProducts.${index}`]: 'Thiếu SKU hoặc tên',
        });
      }
      if (await findProduct(tx, sku)) {
        // SKU đã có trong danh mục (thường do app gợi ý mã trùng): nhập vào sản phẩm
        // đã có thay vì chặn cả phiếu.
        console.warn(`[inventory] SKU ${sku} đã tồn tại, nhập vào sản phẩm cũ.`);
        continue;
      }
      const price = Number(raw?.price ?? 0);
      if (!Number.isFinite(price) || price < 0) {
        throw badRequest('Giá bán của sản phẩm mới không hợp lệ.', {
          [`newProducts.${index}.price`]: 'Phải là số >= 0',
        });
      }
      const barcode = typeof raw?.barcode === 'string' ? raw.barcode : '';
      if (barcode) {
        const duplicated = await tx.get('SELECT sku FROM products WHERE barcode = ?', barcode);
        if (duplicated) {
          throw new AppError(409, 'BARCODE_ALREADY_EXISTS', 'Mã vạch này đã được dùng.', {
            [`newProducts.${index}.barcode`]: 'Mã vạch đã tồn tại',
          });
        }
      }
      const capacityWeight = asText(raw?.capacityWeight);
      if (capacityWeight.length > 80) {
        throw badRequest('Dung tích hoặc khối lượng tối đa 80 ký tự.', {
          [`newProducts.${index}.capacityWeight`]: 'Tối đa 80 ký tự',
        });
      }
      const appearanceDescription = asText(raw?.appearanceDescription);
      if (appearanceDescription.length > 300) {
        throw badRequest('Mô tả ngoại hình tối đa 300 ký tự.', {
          [`newProducts.${index}.appearanceDescription`]: 'Tối đa 300 ký tự',
        });
      }
      const imageBase64 = typeof raw?.imageBase64 === 'string' ? raw.imageBase64 : '';
      const imageMimeType = typeof raw?.imageMimeType === 'string' ? raw.imageMimeType : '';
      if (imageBase64.length > 12_000_000) {
        throw badRequest('Ảnh sản phẩm quá lớn.', {
          [`newProducts.${index}.imageBase64`]: 'Ảnh phải nhỏ hơn 9 MB',
        });
      }
      if (imageBase64 && !['image/jpeg', 'image/png', 'image/webp'].includes(imageMimeType)) {
        throw badRequest('Định dạng ảnh sản phẩm không được hỗ trợ.', {
          [`newProducts.${index}.imageMimeType`]: 'Chỉ hỗ trợ JPEG, PNG hoặc WebP',
        });
      }
      newProducts.push({
        sku,
        name,
        category: asText(raw?.category) || 'Khác',
        unit: asText(raw?.unit) || 'cái',
        price: Math.round(price),
        ...(barcode ? { barcode } : {}),
        ...(capacityWeight ? { capacityWeight } : {}),
        ...(appearanceDescription ? { appearanceDescription } : {}),
        ...(imageBase64 ? { imageBase64, imageMimeType } : {}),
        minThreshold: 10,
      });
    }

    const newSkus = new Set(newProducts.map((product) => product.sku));
    if (newSkus.size !== newProducts.length) {
      throw new AppError(409, 'SKU_ALREADY_EXISTS', 'Danh sách sản phẩm mới bị trùng SKU.');
    }

    const lines = [];
    for (const [index, raw] of rawLines.entries()) {
      const sku = asText(raw?.sku);
      if (!sku) {
        throw badRequest('Dòng nhập hàng thiếu mã SKU.', { [`lines.${index}.sku`]: 'Bắt buộc' });
      }
      if (!newSkus.has(sku) && !(await findProduct(tx, sku))) {
        throw badRequest(`Mã SKU ${sku} chưa tồn tại trong hệ thống.`, {
          [`lines.${index}.sku`]: 'SKU không tồn tại',
        });
      }
      const quantity = asInt(raw?.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        throw badRequest('Số lượng nhập phải lớn hơn 0.', {
          [`lines.${index}.quantity`]: 'Phải > 0',
        });
      }
      const rawImportPrice = Number(raw?.importPrice);
      if (!Number.isFinite(rawImportPrice) || rawImportPrice < 1) {
        throw badRequest('Giá nhập phải lớn hơn 0.', {
          [`lines.${index}.importPrice`]: 'Phải > 0',
        });
      }
      const expiryDate = asText(raw?.expiryDate) || null;
      if (expiryDate) {
        const parsedExpiry = new Date(`${expiryDate}T00:00:00Z`);
        const today = new Date().toISOString().slice(0, 10);
        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) ||
          Number.isNaN(parsedExpiry.getTime()) ||
          parsedExpiry.toISOString().slice(0, 10) !== expiryDate ||
          expiryDate < today
        ) {
          throw badRequest('Ngày hết hạn phải là ngày hợp lệ từ hôm nay trở đi.', {
            [`lines.${index}.expiryDate`]: 'Nhập ngày YYYY-MM-DD hợp lệ',
          });
        }
      }
      const lineBranchId = asText(raw?.branchId);
      if (lineBranchId && lineBranchId !== branchId) {
        throw badRequest('Chi nhánh của dòng hàng khác chi nhánh phiếu.', {
          [`lines.${index}.branchId`]: 'Phải trùng branchId của phiếu',
        });
      }
      lines.push({
        sku,
        quantity,
        importPrice: Math.round(rawImportPrice),
        expiryDate,
      });
    }

    // ---- Ghi dữ liệu (đã validate xong) ----
    for (const product of newProducts) {
      const purchaseLine = lines.find((line) => line.sku === product.sku);
      if (!purchaseLine) {
        throw badRequest(`Sản phẩm mới ${product.sku} cần có dòng giá nhập.`, {
          [`newProducts.${product.sku}`]: 'Cần có trong lines',
        });
      }
      const categoryRow = await findOrCreateCategory(tx, product.category);
      await insertProduct(tx, {
        ...product,
        category: categoryRow.name,
        categoryId: categoryRow.id,
        costPrice: purchaseLine.importPrice,
      });
      // Tạo sẵn dòng tồn 0 ở mọi chi nhánh để chuyển kho về sau không lỗi.
      for (const branch of branches) {
        await createInventoryRow(tx, { branchId: branch.id, sku: product.sku, quantity: 0 });
      }
    }

    const items = [];
    for (const line of lines) {
      const row = await addStock(tx, { branchId, sku: line.sku, quantity: line.quantity });
      await updateProductCostPrice(tx, line.sku, line.importPrice);
      items.push({
        itemId: row.id,
        itemName: row.name,
        quantity: line.quantity,
        unit: row.unit,
        importPrice: line.importPrice,
        expiryDate: line.expiryDate,
      });
    }

    const receiverName = asText(body.receiverName) || auth.name;
    const note = await insertTransfer(tx, {
      id: newId('t'),
      code,
      type: 'IMPORT',
      status: 'RECEIVED',
      fromBranchId: null,
      toBranchId: branchId,
      createdAt: new Date(),
      createdByName: receiverName,
      handlerName: null,
      receiverName,
      handledByName: receiverName,
      items,
      note: asText(body.note) || null,
      shortageItems: [],
    });

    for (const line of lines) {
      await addInventoryLot(tx, {
        branchId,
        sku: line.sku,
        sourceTransferId: note.id,
        quantity: line.quantity,
        expiryDate: line.expiryDate,
      });
    }

    // Phiếu đã lưu xong (hoàn tất) → bỏ nháp cùng mã của tài khoản này.
    await deleteDraftsByCode(tx, auth.id, code);

    console.log(
      `   ↳ phiếu nhập ${code}: ${items.map((item) => `${item.itemName} +${item.quantity}`).join(', ')}`
    );

    const receiptNote = note;
    return {
      receipt: {
        data: { receiptId: newId('pr'), code, note: receiptNote },
        message: `Đã lưu phiếu nhập ${code} và cập nhật tồn kho`,
      },
      notify: {
        branchId,
        branchName: branches.find((branch) => branch.id === branchId)?.name ?? 'chi nhánh',
        code,
        lineCount: lines.length,
        totalQuantity: lines.reduce((sum, line) => sum + line.quantity, 0),
        noteId: note.id,
      },
    };
  });

  // Thông báo sau khi transaction đã commit: nhân viên chi nhánh nhận hàng và Admin.
  try {
    await notifyBranchMembers(db, [created.notify.branchId], {
      type: 'STOCK_IMPORT',
      title: 'Phiếu nhập kho mới',
      message: `${created.notify.code}: nhập ${created.notify.totalQuantity} đơn vị (${created.notify.lineCount} mặt hàng) về ${created.notify.branchName}.`,
      targetPath: '/purchase-history',
      entityType: 'STOCK_TRANSFER',
      entityId: created.notify.noteId,
      eventKey: created.notify.noteId,
    });
  } catch (error) {
    console.warn('[inventory] Không gửi được thông báo nhập kho:', error.message);
  }

  return created.receipt;
};

/**
 * Sửa phiếu nhập đã lưu (nhập sai số lượng/giá): giữ nguyên danh sách mặt
 * hàng, cập nhật số lượng + giá nhập, rồi điều chỉnh tồn kho theo *chênh lệch*
 * so với lần lưu trước để tồn kho luôn khớp lần cập nhật cuối.
 */
export const updatePurchaseReceipt = async (db, auth, receiptId, body) =>
  withTransaction(async (tx) => {
    const note = await getTransfer(tx, asText(receiptId));
    if (!note) throw notFound('Không tìm thấy phiếu nhập.');
    if (note.type !== 'IMPORT') {
      throw badRequest('Chỉ sửa được phiếu nhập kho; phiếu chuyển kho chỉ huỷ được.');
    }
    if (note.status !== 'RECEIVED') {
      throw new AppError(
        409,
        'RECEIPT_NOT_EDITABLE',
        'Chỉ sửa được phiếu nhập đã nhận hàng.'
      );
    }
    await assertCanWrite(tx, auth, note.toBranchId);

    const rawLines = Array.isArray(body.lines) ? body.lines : [];
    if (rawLines.length === 0) {
      throw badRequest('Phiếu nhập phải có ít nhất một mặt hàng.', {
        lines: 'Không được rỗng',
      });
    }
    if (rawLines.length !== note.items.length) {
      throw badRequest(
        'Sửa phiếu chỉ đổi số lượng/giá của mặt hàng đã có, không thêm hoặc bớt dòng.',
        { lines: `Cần đúng ${note.items.length} dòng` }
      );
    }

    const changes = [];
    for (const [index, raw] of rawLines.entries()) {
      const itemId = asText(raw?.itemId);
      const previous = note.items.find((line) => line.itemId === itemId);
      if (!previous) {
        throw new AppError(
          400,
          'INVALID_ITEM',
          `Mặt hàng ở dòng ${index + 1} không thuộc phiếu này.`,
          { [`lines.${index}.itemId`]: 'Không thuộc phiếu' }
        );
      }
      if (changes.some((change) => change.itemId === itemId)) {
        throw badRequest('Mỗi mặt hàng chỉ được xuất hiện một lần trong phiếu.', {
          [`lines.${index}.itemId`]: 'Bị trùng',
        });
      }

      const quantity = asInt(raw?.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        throw badRequest('Số lượng nhập phải lớn hơn 0.', {
          [`lines.${index}.quantity`]: 'Phải > 0',
        });
      }

      const row = await findInventoryById(tx, note.toBranchId, itemId);
      if (!row) {
        throw new AppError(
          400,
          'INVALID_ITEM',
          `Mặt hàng ở dòng ${index + 1} không còn trong kho chi nhánh này.`
        );
      }

      // Không gửi giá nhập (tài khoản không có quyền giá) → giữ giá đã lưu trước đó.
      let importPrice = previous.importPrice;
      if (raw?.importPrice !== undefined && raw?.importPrice !== null) {
        const price = Number(raw.importPrice);
        if (!Number.isFinite(price) || price < 1) {
          throw badRequest('Giá nhập phải lớn hơn 0.', {
            [`lines.${index}.importPrice`]: 'Phải > 0',
          });
        }
        importPrice = Math.round(price);
      }

      changes.push({
        itemId,
        itemName: previous.itemName || row.name,
        unit: previous.unit || row.unit,
        sku: row.sku,
        name: row.name,
        oldQuantity: previous.quantity,
        quantity,
        importPrice,
        expiryDate: previous.expiryDate ?? null,
      });
    }

    for (const change of changes) {
      const delta = change.quantity - change.oldQuantity;
      if (delta > 0) {
        await addStock(tx, {
          branchId: note.toBranchId,
          sku: change.sku,
          quantity: delta,
        });
      } else if (delta < 0) {
        const result = await subtractStock(tx, change.itemId, -delta);
        if (result.changes !== 1) {
          throw new AppError(
            409,
            'INSUFFICIENT_STOCK',
            `"${change.name}" không đủ tồn kho để giảm ${-delta} ${change.unit}.`
          );
        }
      }
      const lotChange = await adjustReceiptLot(tx, {
        branchId: note.toBranchId,
        sku: change.sku,
        sourceTransferId: note.id,
        delta,
        expiryDate: change.expiryDate,
      });
      if (lotChange.changes !== 1) {
        throw new AppError(409, 'RECEIPT_LOT_STOCK_CHANGED', `Không thể điều chỉnh lô tồn của "${change.name}" vì số lượng đã được sử dụng hoặc chuyển đi.`);
      }
      if (change.importPrice !== undefined && change.importPrice !== null) {
        await updateProductCostPrice(tx, change.sku, change.importPrice);
      }
    }

    await replaceTransferItems(tx, note.id, changes);

    const receiverName =
      asText(body.receiverName) || note.receiverName || note.createdByName;
    await updateTransfer(tx, note.id, {
      receiverName,
      handledByName: receiverName,
      note: asText(body.note) || null,
    });

    const updated = await getTransfer(tx, note.id);
    const data = updated;

    console.log(
      `   ↳ sửa phiếu nhập ${note.code}: ${changes
        .map((change) => `${change.sku} ${change.oldQuantity}→${change.quantity}`)
        .join(', ')}`
    );
    return {
      data,
      message: `Đã cập nhật phiếu nhập ${note.code} và điều chỉnh tồn kho`,
    };
  });
