/**
 * Catalog Service v1 + Internal Routes phục vụ Web POS và Order Service (BR-OD-02, BR-CT-02, FR-CT-03).
 * Tách riêng hoàn toàn khỏi các route /api/products/* của Mobile App.
 */
import { readJsonBody } from '../http/respond.mjs';
import { AppError, badRequest, notFound } from '../utils/errors.mjs';

const asText = (v) => (typeof v === 'string' ? v.trim() : '');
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
  unit: row.unit,
  sellingPrice: row.price,
  price: row.price,
  costPrice: row.cost_price ?? null,
  barcode: row.barcode ?? null,
  status: row.status ?? 'ACTIVE',
  minThreshold: row.min_threshold,
  imageFile: row.image_file ?? null,
});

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
      if (category) {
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
        `SELECT sku, name, category, unit, price, cost_price, barcode, min_threshold, image_file,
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

  // GET /api/v1/products/barcode/:barcode — Quét mã vạch tại quầy POS (UC-10, BR-CT-02)
  router.get(
    '/api/v1/products/barcode/:barcode',
    async ({ db, params }) => {
      const code = asText(params.barcode);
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
      if ((row.status ?? 'ACTIVE') !== 'ACTIVE') {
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
