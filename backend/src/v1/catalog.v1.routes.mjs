/**
 * Catalog Service v1 + Internal Routes phục vụ Web POS và Order Service (BR-OD-02, BR-CT-02, FR-CT-03).
 * Toàn bộ API sản phẩm (Web POS và Mobile) dùng chung /api/v1/products.
 */
import { readJsonBody } from '../http/respond.mjs';
import { hasPermission } from '../middleware/auth.mjs';
import { findOrCreateCategory } from '../repositories/categories.repository.mjs';
import {
  insertProduct,
  updateProductCostPrice,
  updateProductDetails,
  updateProductPrice,
} from '../repositories/catalog.repository.mjs';
import { AppError, badRequest, conflict, forbidden, hasFields, notFound } from '../utils/errors.mjs';
import { getProductImage, setPrice } from '../services/inventory.service.mjs';
import { callInternalService } from './httpClient.mjs';
import { isDedicatedOwnerDb } from './crossServiceLookup.mjs';

const asText = (v) => (typeof v === 'string' ? v.trim() : '');
// Ảnh base64 của Expo có thể tới ~12MB.
const MAX_PRODUCT_UPDATE_BODY_BYTES = 15 * 1024 * 1024;
const clampPage = (v) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 1 ? n : 1;
};
const clampSize = (v, fallback = 20) => {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, 100);
};

const mapProductV1 = (row) => ({
  productId: row.sku,
  sku: row.sku,
  name: row.name,
  category: row.category,
  categoryId: row.category_id ?? null,
  unit: row.unit,
  sellingPrice: row.price,
  price: row.price,
  costPrice: row.cost_price ?? null,
  barcode: row.barcode ?? null,
  status: row.status ?? 'ACTIVE',
  minThreshold: row.min_threshold,
  imageFile: row.image_file ?? null,
  imageUrl: row.image_file ? `/api/products/${row.sku}/image` : null,
});

const PRODUCT_V1_SELECT = `SELECT sku, name, category, unit, price, cost_price, barcode, min_threshold, image_file,
        COALESCE(status, N'ACTIVE') AS status
 FROM products`;

const STATUS_VALUES = ['ACTIVE', 'INACTIVE'];

/** Nhận alias `sellingPrice` tương đương `price` (ưu tiên `price` nếu có). */
const pickPriceInput = (body = {}) =>
  body.price !== undefined && body.price !== null && body.price !== ''
    ? body.price
    : body.sellingPrice;

/** Nhận alias `status` (ACTIVE | INACTIVE), kiểm tra hợp lệ. */
const parseStatusInput = (body, fields, fallback) => {
  if (body.status === undefined || body.status === null || body.status === '') return fallback;
  const status = typeof body.status === 'string' ? body.status.trim().toUpperCase() : '';
  if (!STATUS_VALUES.includes(status)) {
    fields.status = 'Chỉ nhận ACTIVE hoặc INACTIVE.';
    return fallback;
  }
  return status;
};

/**
 * Nhận alias `imageUrl`. Hỗ trợ dạng data URL ảnh (data:image/...;base64,...)
 * để lưu vào products.image_base64/image_mime_type. URL thường hoặc đường dẫn ảnh
 * được chấp nhận (không báo lỗi) và giữ nguyên ảnh hiện có.
 */
const parseImageAlias = (body, fields) => {
  const raw = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '';
  if (!raw) return {};
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(raw);
  if (!match) return {};
  const mime = match[1].toLowerCase();
  const base64 = match[2].replace(/\s+/g, '');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
    fields.imageUrl = 'Chỉ hỗ trợ ảnh JPEG, PNG hoặc WebP.';
    return {};
  }
  if (base64.length > 12_000_000) {
    fields.imageUrl = 'Ảnh quá lớn (tối đa khoảng 9 MB).';
    return {};
  }
  return { imageMimeType: mime, imageBase64: base64 };
};

/** Chuẩn hoá + kiểm tra dữ liệu tạo sản phẩm (M6). */
export const validateNewProduct = (body = {}) => {
  const sku = asText(body.sku);
  const name = asText(body.name);
  const category = asText(body.category);
  const unit = asText(body.unit);
  const barcode = asText(body.barcode);
  const capacityWeight = asText(body.capacityWeight);
  const appearanceDescription = asText(body.appearanceDescription);
  const fields = {};

  if (!sku) fields.sku = 'Mã SKU không được để trống.';
  else if (sku.length > 20) fields.sku = 'Mã SKU tối đa 20 ký tự.';
  else if (!/^[A-Za-z0-9._-]+$/.test(sku)) {
    fields.sku = 'Mã SKU chỉ gồm chữ, số và các ký tự . _ -';
  }
  if (!name) fields.name = 'Tên sản phẩm không được để trống.';
  else if (name.length > 160) fields.name = 'Tên sản phẩm tối đa 160 ký tự.';
  if (!category) fields.category = 'Danh mục không được để trống.';
  else if (category.length > 50) fields.category = 'Danh mục tối đa 50 ký tự.';
  if (!unit) fields.unit = 'Đơn vị không được để trống.';
  else if (unit.length > 20) fields.unit = 'Đơn vị tối đa 20 ký tự.';
  if (barcode.length > 50) fields.barcode = 'Mã vạch tối đa 50 ký tự.';
  if (capacityWeight.length > 80) fields.capacityWeight = 'Tối đa 80 ký tự.';
  if (appearanceDescription.length > 300) fields.appearanceDescription = 'Tối đa 300 ký tự.';

  const rawPrice = Number(pickPriceInput(body));
  if (!Number.isFinite(rawPrice) || rawPrice < 0) {
    fields.price = 'Giá bán phải là số không âm.';
  }

  const rawMin = body.minThreshold === undefined || body.minThreshold === null ? 10 : Number(body.minThreshold);
  if (!Number.isInteger(rawMin) || rawMin < 0 || rawMin > 1_000_000) {
    fields.minThreshold = 'Nhập số nguyên từ 0 đến 1.000.000';
  }

  const rawCost = body.costPrice === undefined || body.costPrice === null ? null : Number(body.costPrice);
  if (rawCost !== null && (!Number.isFinite(rawCost) || rawCost < 0)) {
    fields.costPrice = 'Giá nhập phải là số không âm.';
  }

  const status = parseStatusInput(body, fields, 'ACTIVE');
  const image = parseImageAlias(body, fields);

  if (hasFields(fields)) {
    throw badRequest('Thông tin sản phẩm không hợp lệ.', fields);
  }

  return {
    sku,
    name,
    category,
    unit,
    price: Math.round(rawPrice),
    costPrice: rawCost === null ? null : Math.round(rawCost),
    barcode: barcode || null,
    capacityWeight: capacityWeight || null,
    appearanceDescription: appearanceDescription || null,
    minThreshold: rawMin,
    status,
    ...image,
  };
};

/** M6: POST /api/v1/products — tạo sản phẩm mới, trạng thái ban đầu ACTIVE. */
export const createProductV1 = async (db, _auth, body = {}) => {
  const input = validateNewProduct(body);

  const existing = await db.get('SELECT sku FROM products WHERE sku = ?', input.sku);
  if (existing) {
    throw conflict('SKU_ALREADY_EXISTS', `Sản phẩm có mã SKU "${input.sku}" đã tồn tại.`);
  }
  if (input.barcode) {
    const duplicated = await db.get(
      'SELECT sku FROM products WHERE barcode = ?',
      input.barcode
    );
    if (duplicated) {
      throw conflict(
        'BARCODE_ALREADY_EXISTS',
        `Mã vạch "${input.barcode}" đã được dùng cho sản phẩm ${duplicated.sku}.`
      );
    }
  }

  const category = await findOrCreateCategory(db, input.category);

  try {
    await insertProduct(db, {
      ...input,
      category: category.name,
      categoryId: category.id,
    });
    if (input.status && input.status !== 'ACTIVE') {
      await db.run('UPDATE products SET status = ? WHERE sku = ?', input.status, input.sku);
    }
  } catch (error) {
    // Hai request tạo cùng lúc có thể vượt qua bước kiểm tra trùng → unique index chặn.
    if (error?.number === 2601 || error?.number === 2627) {
      const isBarcode = /barcode/i.test(error.message ?? '');
      throw conflict(
        isBarcode ? 'BARCODE_ALREADY_EXISTS' : 'SKU_ALREADY_EXISTS',
        isBarcode ? 'Mã vạch này đã được dùng cho sản phẩm khác.' : 'Mã SKU này đã tồn tại.'
      );
    }
    throw error;
  }

  const row = await db.get(`${PRODUCT_V1_SELECT} WHERE sku = ?`, input.sku);
  return { data: mapProductV1(row), status: 201 };
};

/** Chuẩn hoá + kiểm tra dữ liệu sửa sản phẩm (M8). SKU không đổi. */
export const validateProductUpdate = (body = {}) => {
  const name = asText(body.name);
  const category = asText(body.category);
  const unit = asText(body.unit);
  const barcode = asText(body.barcode);
  const capacityWeight = asText(body.capacityWeight);
  const appearanceDescription = asText(body.appearanceDescription);
  const fields = {};

  if (!name) fields.name = 'Tên sản phẩm không được để trống.';
  else if (name.length > 160) fields.name = 'Tên sản phẩm tối đa 160 ký tự.';
  if (!category) fields.category = 'Danh mục không được để trống.';
  else if (category.length > 50) fields.category = 'Danh mục tối đa 50 ký tự.';
  if (!unit) fields.unit = 'Đơn vị không được để trống.';
  else if (unit.length > 20) fields.unit = 'Đơn vị tối đa 20 ký tự.';
  if (barcode.length > 50) fields.barcode = 'Mã vạch tối đa 50 ký tự.';
  if (capacityWeight.length > 80) fields.capacityWeight = 'Tối đa 80 ký tự.';
  if (appearanceDescription.length > 300) fields.appearanceDescription = 'Tối đa 300 ký tự.';

  const rawMin = body.minThreshold === undefined || body.minThreshold === null ? 10 : Number(body.minThreshold);
  if (!Number.isInteger(rawMin) || rawMin < 0 || rawMin > 1_000_000) {
    fields.minThreshold = 'Nhập số nguyên từ 0 đến 1.000.000';
  }

  let costPrice;
  if (body.costPrice !== undefined && body.costPrice !== null && body.costPrice !== '') {
    const rawCost = Number(body.costPrice);
    if (!Number.isFinite(rawCost) || rawCost < 0) {
      fields.costPrice = 'Giá nhập phải là số không âm.';
    } else {
      costPrice = Math.round(rawCost);
    }
  }

  let price;
  const priceInput = pickPriceInput(body);
  if (priceInput !== undefined && priceInput !== null && priceInput !== '') {
    const rawPrice = Number(priceInput);
    if (!Number.isFinite(rawPrice) || rawPrice < 0) {
      fields.price = 'Giá bán phải là số không âm.';
    } else {
      price = Math.round(rawPrice);
    }
  }

  const status = parseStatusInput(body, fields, undefined);
  const image = parseImageAlias(body, fields);

  if (hasFields(fields)) {
    throw badRequest('Thông tin sản phẩm không hợp lệ.', fields);
  }

  return {
    name,
    category,
    unit,
    barcode: barcode || null,
    capacityWeight: capacityWeight || null,
    appearanceDescription: appearanceDescription || null,
    minThreshold: rawMin,
    costPrice,
    price,
    status,
    ...image,
  };
};

/** M8: PATCH /api/v1/products/:sku — sửa thông tin sản phẩm (không đổi SKU). */
export const updateProductV1 = async (db, auth, sku, body = {}) => {
  const productSku = asText(sku);
  if (!productSku) throw badRequest('Thiếu mã SKU.');

  const existing = await db.get('SELECT sku FROM products WHERE sku = ?', productSku);
  if (!existing) throw notFound(`Không tìm thấy sản phẩm có mã ${productSku}.`);

  const input = validateProductUpdate(body);

  if (input.barcode) {
    const duplicated = await db.get(
      'SELECT sku FROM products WHERE barcode = ? AND sku <> ?',
      input.barcode,
      productSku
    );
    if (duplicated) {
      throw conflict(
        'BARCODE_ALREADY_EXISTS',
        `Mã vạch "${input.barcode}" đã được dùng cho sản phẩm ${duplicated.sku}.`
      );
    }
  }

  if (input.price !== undefined && !(await hasPermission(db, auth, 'pricing'))) {
    throw forbidden('Tài khoản không có quyền chỉnh giá bán.');
  }

  const directImageBase64 = typeof body?.imageBase64 === 'string' ? body.imageBase64 : '';
  const imageBase64 = directImageBase64 || (typeof input.imageBase64 === 'string' ? input.imageBase64 : '');
  const imageMimeType =
    (directImageBase64
      ? typeof body?.imageMimeType === 'string'
        ? body.imageMimeType
        : ''
      : input.imageMimeType) || '';
  if (imageBase64.length > 12_000_000) throw badRequest('Ảnh sản phẩm quá lớn.');
  if (imageBase64 && !['image/jpeg', 'image/png', 'image/webp'].includes(imageMimeType)) {
    throw badRequest('Định dạng ảnh chỉ hỗ trợ JPEG, PNG hoặc WebP.');
  }

  const category = await findOrCreateCategory(db, input.category);

  try {
    await updateProductDetails(db, productSku, {
      name: input.name,
      category: category.name,
      categoryId: category.id,
      unit: input.unit,
      barcode: input.barcode,
      capacityWeight: input.capacityWeight,
      appearanceDescription: input.appearanceDescription,
      minThreshold: input.minThreshold,
      ...(imageBase64 ? { imageBase64, imageMimeType } : {}),
    });
  } catch (error) {
    if (error?.number === 2601 || error?.number === 2627) {
      throw conflict('BARCODE_ALREADY_EXISTS', 'Mã vạch này đã được dùng cho sản phẩm khác.');
    }
    throw error;
  }

  if (input.costPrice !== undefined) {
    await updateProductCostPrice(db, productSku, input.costPrice);
  }
  if (input.price !== undefined) {
    await updateProductPrice(db, productSku, input.price);
  }
  if (input.status !== undefined) {
    await db.run('UPDATE products SET status = ? WHERE sku = ?', input.status, productSku);
  }

  const row = await db.get(`${PRODUCT_V1_SELECT} WHERE sku = ?`, productSku);
  return { data: mapProductV1(row), message: 'Đã cập nhật thông tin sản phẩm.' };
};

/** Bảng có dữ liệu tham chiếu tới sản phẩm — dùng để chặn xoá cứng. */
export const PRODUCT_RELATED_QUERIES = [
  ['inventory', 'SELECT COUNT(*) AS total FROM inventory WHERE sku = ?'],
  ['order_items', 'SELECT COUNT(*) AS total FROM order_items WHERE sku = ?'],
  [
    'stock_transfer_items',
    `SELECT COUNT(*) AS total FROM stock_transfer_items sti
     LEFT JOIN inventory i ON i.id = sti.item_id
     WHERE sti.item_id = ? OR i.sku = ?`,
  ],
  [
    'stock_transfer_shortage_lines',
    `SELECT COUNT(*) AS total FROM stock_transfer_shortage_lines s
     LEFT JOIN inventory i ON i.id = s.item_id
     WHERE s.item_id = ? OR i.sku = ?`,
  ],
  ['inventory_lots', 'SELECT COUNT(*) AS total FROM inventory_lots WHERE sku = ?'],
  ['expired_disposals', 'SELECT COUNT(*) AS total FROM expired_disposals WHERE sku = ?'],
  ['expired_disposal_drafts', 'SELECT COUNT(*) AS total FROM expired_disposal_drafts WHERE sku = ?'],
  ['stock_audit_items', 'SELECT COUNT(*) AS total FROM stock_audit_items WHERE sku = ?'],
];

/** Đếm dữ liệu đang tham chiếu tới sản phẩm (tồn kho, đơn, phiếu kho...). */
export const countProductRelatedData = async (db, sku) => {
  if (isDedicatedOwnerDb(db, 'catalog')) {
    const qs = `?sku=${encodeURIComponent(sku)}`;
    const [invUsage, ordUsage] = await Promise.all([
      callInternalService({ service: 'inventory', method: 'GET', path: `/internal/inventories/product-usage${qs}`, caller: 'catalog-service' }),
      callInternalService({ service: 'order', method: 'GET', path: `/internal/orders/product-usage${qs}`, caller: 'catalog-service' }),
    ]);
    return Number(invUsage?.count ?? 0) + Number(ordUsage?.count ?? 0);
  }
  let total = 0;
  for (const [, sql] of PRODUCT_RELATED_QUERIES) {
    const params = sql.includes('OR') ? [sku, sku] : [sku];
    const row = await db.get(sql, ...params);
    total += Number(row?.total ?? 0);
  }
  return total;
};

/** PUT /api/v1/products/:productId — sửa toàn bộ thông tin sản phẩm, không đổi SKU. */
export const replaceProductV1 = async (db, auth, productId, body = {}) => {
  const productSku = asText(productId);
  if (!productSku) throw badRequest('Thiếu mã sản phẩm.');
  const bodySku = asText(body.sku);
  if (bodySku && bodySku !== productSku) {
    throw badRequest('Không đổi được mã SKU.', {
      sku: 'Mã SKU không được đổi khi cập nhật sản phẩm.',
    });
  }
  return updateProductV1(db, auth, productSku, body);
};

/** DELETE /api/v1/products/:productId — xoá cứng khi chưa có dữ liệu tham chiếu; còn dữ liệu thì 409. */
export const deleteProductV1 = async (db, _auth, productId) => {
  const productSku = asText(productId);
  if (!productSku) throw badRequest('Thiếu mã sản phẩm.');

  const existing = await db.get('SELECT sku FROM products WHERE sku = ?', productSku);
  if (!existing) throw notFound('Không tìm thấy sản phẩm.');

  const related = await countProductRelatedData(db, productSku);
  if (related > 0) {
    throw conflict(
      'PRODUCT_HAS_DATA',
      'Sản phẩm còn dữ liệu liên quan (tồn kho, đơn hàng, phiếu kho...), không thể xoá. Hãy dùng PATCH /api/v1/products/:sku/status để ngừng bán.'
    );
  }

  try {
    await db.run('DELETE FROM products WHERE sku = ?', productSku);
  } catch (error) {
    if (error?.number === 547) {
      throw conflict(
        'PRODUCT_HAS_DATA',
        'Sản phẩm còn dữ liệu liên quan, không thể xoá.'
      );
    }
    throw error;
  }
  return { data: { productId: productSku, deleted: true } };
};

/** M6: PATCH /api/v1/products/:sku/status — ngừng bán / bán lại. */
export const updateProductStatusV1 = async (db, _auth, sku, body = {}) => {
  const productSku = asText(sku);
  if (!productSku) throw badRequest('Thiếu mã SKU.');
  const status = asText(body.status).toUpperCase();
  if (!STATUS_VALUES.includes(status)) {
    throw badRequest('Trạng thái sản phẩm không hợp lệ.', {
      status: 'Chỉ nhận ACTIVE hoặc INACTIVE',
    });
  }

  const existing = await db.get('SELECT sku FROM products WHERE sku = ?', productSku);
  if (!existing) throw notFound(`Không tìm thấy sản phẩm có mã ${productSku}.`);

  await db.run(
    `UPDATE products SET status = ? WHERE sku = ?`,
    status,
    productSku
  );
  const row = await db.get(`${PRODUCT_V1_SELECT} WHERE sku = ?`, productSku);
  return { data: mapProductV1(row) };
};

export const registerCatalogV1Routes = (router) => {
  // GET /api/v1/products — Tìm kiếm sản phẩm cho POS (chỉ ACTIVE khi truyền status=ACTIVE)
  router.get(
    '/api/v1/products',
    async ({ db, query }) => {
      const page = clampPage(query.page);
      const size = clampSize(query.size, 50);
      const keyword = asText(query.keyword);
      const barcode = asText(query.barcode);
      const category = asText(query.category || query.categoryId);
      const categoryId = asText(query.categoryId);
      const status = asText(query.status).toUpperCase();

      const where = [];
      const params = [];

      if (status) {
        where.push("COALESCE(status, N'ACTIVE') = ?");
        params.push(status);
      }
      if (barcode) {
        where.push('barcode = ?');
        params.push(barcode);
      }
      if (categoryId) {
        where.push('category_id = ?');
        params.push(categoryId);
      } else if (category) {
        where.push('category = ?');
        params.push(category);
      }
      if (keyword) {
        where.push('(name LIKE ? OR sku LIKE ? OR barcode LIKE ?)');
        const like = `%${keyword}%`;
        params.push(like, like, like);
      }

      const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const countRow = await db.get(
        `SELECT COUNT(*) AS total FROM products ${clause}`,
        ...params
      );
      const total = countRow?.total ?? 0;

      const rows = await db.all(
        `SELECT sku, name, category, category_id, unit, price, cost_price, barcode, min_threshold, image_file,
                COALESCE(status, N'ACTIVE') AS status
         FROM products ${clause}
         ORDER BY sku
         OFFSET ${(page - 1) * size} ROWS FETCH NEXT ${size} ROWS ONLY`,
        ...params
      );

      return {
        data: rows.map(mapProductV1),
        meta: { page, size, total },
      };
    },
    { permission: null }
  );

  // POST /api/v1/products — Tạo sản phẩm mới (M6, QT-03)
  router.post(
    '/api/v1/products',
    async ({ db, auth, req }) => createProductV1(db, auth, await readJsonBody(req)),
    { permission: 'products' }
  );

  // PATCH /api/v1/products/:sku/status — Ngừng bán / bán lại (M6, QT-03)
  router.patch(
    '/api/v1/products/:sku/status',
    async ({ db, auth, params, req }) =>
      updateProductStatusV1(db, auth, params.sku, await readJsonBody(req)),
    { permission: 'products' }
  );

  // PATCH /api/v1/products/:sku — Sửa thông tin sản phẩm (M8, QT-03)
  router.patch(
    '/api/v1/products/:sku',
    async ({ db, auth, params, req }) =>
      updateProductV1(
        db,
        auth,
        params.sku,
        await readJsonBody(req, MAX_PRODUCT_UPDATE_BODY_BYTES)
      ),
    { permission: 'products' }
  );

  // GET /api/v1/products/:sku/image — ảnh sản phẩm (bọc lại service sẵn có, giữ legacy)
  router.get(
    '/api/v1/products/:sku/image',
    ({ db, auth, params }) => getProductImage(db, auth, params.sku),
    { permission: null }
  );

  // PATCH /api/v1/products/:sku/price — chỉnh giá bán, cần quyền pricing (như legacy)
  router.patch(
    '/api/v1/products/:sku/price',
    async ({ db, auth, params, req }) =>
      setPrice(db, auth, params.sku, await readJsonBody(req)),
    { permission: 'pricing' }
  );

  // GET /api/v1/products/barcode/:barcode — Quét mã vạch tại quầy POS (UC-10, BR-CT-02)
  // Mặc định vẫn 409 PRODUCT_INACTIVE cho POS; ?includeInactive=true để tra cứu/kiểm kho.
  router.get(
    '/api/v1/products/barcode/:barcode',
    async ({ db, params, query }) => {
      const code = asText(params.barcode);
      const includeInactive = query?.includeInactive === 'true' || query?.includeInactive === '1';
      if (!code) throw badRequest('Vui lòng truyền mã barcode.');

      const row = await db.get(
        `SELECT sku, name, category, unit, price, cost_price, barcode, min_threshold, image_file,
                COALESCE(status, N'ACTIVE') AS status
         FROM products
         WHERE barcode = ? OR sku = ?`,
        code,
        code
      );
      if (!row) {
        throw notFound(`Không tìm thấy sản phẩm với mã "${code}".`);
      }
      if ((row.status ?? 'ACTIVE') !== 'ACTIVE' && !includeInactive) {
        throw new AppError(
          409,
          'PRODUCT_INACTIVE',
          `Sản phẩm "${row.name}" đã ngừng kinh doanh, không thể bán tại quầy POS.`
        );
      }
      return { data: mapProductV1(row) };
    },
    { permission: null }
  );

  // GET /api/v1/products/:productId
  router.get(
    '/api/v1/products/:productId',
    async ({ db, params }) => {
      const id = asText(params.productId);
      const row = await db.get(
        `SELECT sku, name, category, unit, price, cost_price, barcode, min_threshold, image_file,
                COALESCE(status, N'ACTIVE') AS status
         FROM products WHERE sku = ?`,
        id
      );
      if (!row) throw notFound('Không tìm thấy sản phẩm.');
      return { data: mapProductV1(row) };
    },
    { permission: null }
  );

  // PUT /api/v1/products/:productId — sửa toàn bộ thông tin sản phẩm (M8)
  router.put(
    '/api/v1/products/:productId',
    async ({ db, auth, params, req }) =>
      replaceProductV1(
        db,
        auth,
        params.productId,
        await readJsonBody(req, MAX_PRODUCT_UPDATE_BODY_BYTES)
      ),
    { permission: 'products' }
  );

  // DELETE /api/v1/products/:productId — xoá sản phẩm khi chưa có dữ liệu tham chiếu
  router.delete(
    '/api/v1/products/:productId',
    async ({ db, auth, params }) => deleteProductV1(db, auth, params.productId),
    { permission: 'products' }
  );

  // INTERNAL: GET /internal/products — danh sách toàn bộ sản phẩm cho Inventory Service
  router.get(
    '/internal/products',
    async ({ db }) => {
      const rows = await db.all(
        `SELECT sku, name, category, category_id, unit, price, cost_price, barcode,
                capacity_weight, appearance_description, min_threshold, image_file,
                COALESCE(status, N'ACTIVE') AS status
         FROM products
         ORDER BY sku`
      );
      return {
        data: rows.map((row) => ({
          ...mapProductV1(row),
          categoryId: row.category_id ?? null,
          capacityWeight: row.capacity_weight ?? null,
          appearanceDescription: row.appearance_description ?? null,
        })),
      };
    },
    { internal: true }
  );

  // INTERNAL: POST /internal/products — Inventory Service tạo sản phẩm mới khi nhập kho (legacy purchase-receipts)
  router.post(
    '/internal/products',
    async ({ db, req }) => {
      const body = await readJsonBody(req);
      const sku = asText(body.sku);
      if (!sku) throw badRequest('Thiếu mã SKU sản phẩm.');

      const existing = await db.get(`${PRODUCT_V1_SELECT} WHERE sku = ?`, sku);
      if (existing) {
        return { data: mapProductV1(existing), reused: true };
      }

      const barcode = asText(body.barcode);
      if (barcode) {
        const duplicated = await db.get('SELECT sku FROM products WHERE barcode = ?', barcode);
        if (duplicated) {
          throw conflict(
            'BARCODE_ALREADY_EXISTS',
            `Mã vạch "${barcode}" đã được dùng cho sản phẩm ${duplicated.sku}.`,
            { barcode: 'Mã vạch đã tồn tại' }
          );
        }
      }

      const name = asText(body.name);
      if (!name) throw badRequest('Thiếu tên sản phẩm.');
      const categoryName = asText(body.category) || 'Khác';
      const unit = asText(body.unit) || 'cái';
      const rawPrice = Number(body.price ?? 0);
      if (!Number.isFinite(rawPrice) || rawPrice < 0) {
        throw badRequest('Giá bán không hợp lệ.');
      }
      const rawCost = body.costPrice === undefined || body.costPrice === null ? null : Number(body.costPrice);
      if (rawCost !== null && (!Number.isFinite(rawCost) || rawCost < 0)) {
        throw badRequest('Giá nhập không hợp lệ.');
      }
      const rawMin = body.minThreshold === undefined || body.minThreshold === null ? 10 : Number(body.minThreshold);

      const category = await findOrCreateCategory(db, categoryName);
      await insertProduct(db, {
        sku,
        name,
        category: category.name,
        categoryId: category.id,
        unit,
        price: Math.round(rawPrice),
        costPrice: rawCost === null ? null : Math.round(rawCost),
        barcode: barcode || null,
        capacityWeight: asText(body.capacityWeight) || null,
        appearanceDescription: asText(body.appearanceDescription) || null,
        imageMimeType: asText(body.imageMimeType) || null,
        imageBase64: typeof body.imageBase64 === 'string' && body.imageBase64 ? body.imageBase64 : null,
        minThreshold: Number.isInteger(rawMin) && rawMin >= 0 ? rawMin : 10,
      });

      const created = await db.get(`${PRODUCT_V1_SELECT} WHERE sku = ?`, sku);
      return { data: mapProductV1(created), status: 201 };
    },
    { internal: true }
  );

  // INTERNAL: PATCH /internal/products/:sku/cost-price — Inventory Service đồng bộ giá nhập mới nhất
  router.patch(
    '/internal/products/:sku/cost-price',
    async ({ db, params, req }) => {
      const sku = asText(params.sku);
      const body = await readJsonBody(req);
      const costPrice = body.costPrice === null ? null : Math.round(Number(body.costPrice));
      if (!sku) throw badRequest('Thiếu mã SKU.');
      if (costPrice !== null && (!Number.isFinite(costPrice) || costPrice < 0)) {
        throw badRequest('costPrice không hợp lệ.');
      }
      await updateProductCostPrice(db, sku, costPrice);
      return { data: { sku, costPrice } };
    },
    { internal: true }
  );

  // INTERNAL: POST /internal/products/batch — Order Service lấy giá bán chuẩn tại thời điểm thanh toán (BR-OD-02)
  router.post(
    '/internal/products/batch',
    async ({ db, req }) => {
      const body = await readJsonBody(req);
      const ids = Array.isArray(body.productIds)
        ? body.productIds.map((x) => asText(x)).filter(Boolean)
        : [];
      if (ids.length === 0) return { data: [] };

      const uniqueIds = [...new Set(ids)];
      const placeholders = uniqueIds.map(() => '?').join(', ');
      const rows = await db.all(
        `SELECT sku, name, category, unit, price, cost_price, barcode, min_threshold, image_file,
                COALESCE(status, N'ACTIVE') AS status
         FROM products
         WHERE sku IN (${placeholders}) OR barcode IN (${placeholders})`,
        ...uniqueIds,
        ...uniqueIds
      );
      return { data: rows.map(mapProductV1) };
    },
    { internal: true }
  );
};
