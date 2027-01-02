/**
 * Catalog Service v1 — CRUD danh mục sản phẩm (M7, QT-03).
 *   - GET    /api/v1/categories       (danh sách + số sản phẩm, phân trang, lọc keyword)
 *   - GET    /api/v1/categories/:id   (chi tiết danh mục + số sản phẩm)
 *   - POST   /api/v1/categories       (tạo; chặn trùng tên 409)
 *   - PUT    /api/v1/categories/:id   (đổi tên; đồng bộ products.category)
 *   - DELETE /api/v1/categories/:id   (chặn xoá khi còn sản phẩm, kể cả INACTIVE)
 *
 * Bảng `categories` tách riêng; `products.category_id` là khóa ngoại.
 * Cột text `products.category` được giữ và đồng bộ để app cũ đọc như trước.
 */
import { readJsonBody } from '../http/respond.mjs';
import { hasPermission } from '../middleware/auth.mjs';
import {
  countProductsInCategory,
  deleteCategoryRow,
  findCategoryById,
  findCategoryIdByName,
  insertCategoryRow,
  listCategoryRows,
  mapCategoryRow,
  updateCategoryDetails,
} from '../repositories/categories.repository.mjs';
import { AppError, badRequest, conflict, forbidden, hasFields, notFound } from '../utils/errors.mjs';
import { newId } from '../utils/ids.mjs';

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

const assertProductsPermission = async (db, auth) => {
  if (!(await hasPermission(db, auth, 'products'))) {
    throw forbidden('Tài khoản không có quyền quản lý danh mục.');
  }
};

export const validateCategoryInput = (body = {}) => {
  const name = asText(body.name);
  const description = asText(body.description);
  const fields = {};
  if (!name) fields.name = 'Tên danh mục không được để trống.';
  else if (name.length > 50) fields.name = 'Tên danh mục tối đa 50 ký tự.';
  if (description.length > 200) fields.description = 'Mô tả tối đa 200 ký tự.';
  if (hasFields(fields)) {
    throw badRequest('Thông tin danh mục không hợp lệ.', fields);
  }
  return { name, description };
};

export const listCategoriesV1 = async (db, _auth, query = {}) => {
  const page = clampPage(query.page);
  const size = clampSize(query.size, 50);
  const keyword = asText(query.keyword);
  const { rows, total } = await listCategoryRows(db, { keyword, page, size });
  return {
    data: rows.map(mapCategoryRow),
    meta: { page, size, total },
  };
};

export const getCategoryV1 = async (db, auth, id) => {
  const categoryId = asText(id);
  if (!categoryId) throw badRequest('Thiếu mã danh mục.');
  const current = await findCategoryById(db, categoryId);
  if (!current) throw notFound('Không tìm thấy danh mục.');
  return { data: mapCategoryRow(current) };
};

export const createCategoryV1 = async (db, auth, body = {}) => {
  await assertProductsPermission(db, auth);
  const { name, description } = validateCategoryInput(body);

  const duplicated = await findCategoryIdByName(db, name);
  if (duplicated) {
    throw conflict('CATEGORY_NAME_EXISTS', `Danh mục "${name}" đã tồn tại.`);
  }

  const id = newId('cat');
  try {
    await insertCategoryRow(db, { id, name, description });
  } catch (error) {
    if (error?.number === 2601 || error?.number === 2627) {
      throw conflict('CATEGORY_NAME_EXISTS', `Danh mục "${name}" đã tồn tại.`);
    }
    throw error;
  }

  return { data: { id, categoryId: id, name, description, productCount: 0 }, status: 201 };
};

export const updateCategoryV1 = async (db, auth, id, body = {}) => {
  await assertProductsPermission(db, auth);
  const categoryId = asText(id);
  if (!categoryId) throw badRequest('Thiếu mã danh mục.');
  const current = await findCategoryById(db, categoryId);
  if (!current) throw notFound('Không tìm thấy danh mục.');

  const { name, description } = validateCategoryInput(body);
  const duplicated = await findCategoryIdByName(db, name);
  if (duplicated && duplicated.id !== categoryId) {
    throw conflict('CATEGORY_NAME_EXISTS', `Danh mục "${name}" đã tồn tại.`);
  }

  await updateCategoryDetails(db, categoryId, { name, description });
  const updated = await findCategoryById(db, categoryId);
  return { data: mapCategoryRow(updated) };
};

export const deleteCategoryV1 = async (db, auth, id) => {
  await assertProductsPermission(db, auth);
  const categoryId = asText(id);
  if (!categoryId) throw badRequest('Thiếu mã danh mục.');
  const current = await findCategoryById(db, categoryId);
  if (!current) throw notFound('Không tìm thấy danh mục.');

  const productCount = await countProductsInCategory(db, categoryId);
  if (productCount > 0) {
    throw conflict(
      'CATEGORY_HAS_PRODUCTS',
      `Danh mục "${current.name}" còn ${productCount} sản phẩm, không thể xoá.`
    );
  }

  await deleteCategoryRow(db, categoryId);
  return { data: { id: categoryId, deleted: true } };
};

export const registerCategoriesV1Routes = (router) => {
  // GET /api/v1/categories
  router.get(
    '/api/v1/categories',
    async ({ db, auth, query }) => listCategoriesV1(db, auth, query),
    { permission: null }
  );

  // GET /api/v1/categories/:id
  router.get(
    '/api/v1/categories/:id',
    async ({ db, auth, params }) => getCategoryV1(db, auth, params.id),
    { permission: null }
  );

  // POST /api/v1/categories
  router.post(
    '/api/v1/categories',
    async ({ db, auth, req }) => createCategoryV1(db, auth, await readJsonBody(req)),
    { permission: 'products' }
  );

  // PUT /api/v1/categories/:id
  router.put(
    '/api/v1/categories/:id',
    async ({ db, auth, params, req }) =>
      updateCategoryV1(db, auth, params.id, await readJsonBody(req)),
    { permission: 'products' }
  );

  // DELETE /api/v1/categories/:id
  router.delete(
    '/api/v1/categories/:id',
    async ({ db, auth, params }) => deleteCategoryV1(db, auth, params.id),
    { permission: 'products' }
  );
};
