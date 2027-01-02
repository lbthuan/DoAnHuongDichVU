/**
 * Repository danh mục sản phẩm (M7).
 * Chỉ chứa câu SQL; nghiệp vụ nằm ở v1/categories.v1.routes.mjs.
 */
import { newId } from '../utils/ids.mjs';

const asText = (value) => (typeof value === 'string' ? value.trim() : '');

export const mapCategoryRow = (row) => ({
  id: row.id,
  categoryId: row.id,
  name: row.name,
  description: row.description ?? null,
  productCount: Number(row.product_count ?? 0),
});

export const listCategoryRows = async (db, { keyword = '', page = 1, size = 50 } = {}) => {
  const where = keyword ? 'WHERE c.name LIKE ?' : '';
  const params = keyword ? [`%${keyword}%`] : [];

  const countRow = await db.get(
    `SELECT COUNT(*) AS total FROM categories c ${where}`,
    ...params
  );
  const total = Number(countRow?.total ?? 0);

  const rows = await db.all(
    `SELECT c.id, c.name, c.description, COUNT(p.sku) AS product_count
     FROM categories c
     LEFT JOIN products p ON p.category_id = c.id
     ${where}
     GROUP BY c.id, c.name, c.description
     ORDER BY c.name
     OFFSET ${(page - 1) * size} ROWS FETCH NEXT ${size} ROWS ONLY`,
    ...params
  );

  return { rows, total };
};

export const findCategoryById = async (db, id) => {
  const row = await db.get(
    `SELECT c.id, c.name, c.description,
            (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS product_count
     FROM categories c WHERE c.id = ?`,
    asText(id)
  );
  return row ?? null;
};

export const findCategoryIdByName = async (db, name) => {
  const row = await db.get(
    'SELECT id FROM categories WHERE LOWER(name) = LOWER(?)',
    asText(name)
  );
  return row ?? null;
};

export const findCategoryByName = async (db, name) => {
  const row = await db.get(
    'SELECT id, name, description FROM categories WHERE LOWER(name) = LOWER(?)',
    asText(name)
  );
  return row ?? null;
};

/**
 * Tìm danh mục theo tên (không phân biệt hoa thường); chưa có thì tạo mới.
 * Dùng cho các luồng sản phẩm hiện có (tạo/sửa sản phẩm, phiếu nhập) để
 * `products.category_id` luôn có giá trị.
 */
export const findOrCreateCategory = async (db, rawName) => {
  const name = asText(rawName) || 'Khác';
  const found = await findCategoryByName(db, name);
  if (found) return found;

  const id = newId('cat');
  const now = new Date();
  try {
    await db.run(
      'INSERT INTO categories (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)',
      id,
      name,
      now,
      now
    );
  } catch (error) {
    // Request đồng thời có thể vừa tạo cùng tên → unique index chặn, đọc lại bản ghi.
    if (error?.number === 2601 || error?.number === 2627) {
      const existing = await findCategoryByName(db, name);
      if (existing) return existing;
    }
    throw error;
  }
  return { id, name };
};

export const insertCategoryRow = async (db, { id, name, description = null }) => {
  const now = new Date();
  await db.run(
    'INSERT INTO categories (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    id,
    name,
    description,
    now,
    now
  );
};

export const updateCategoryDetails = async (db, id, { name, description } = {}) => {
  const current = await findCategoryById(db, id);
  if (!current) return null;
  const nextName = name !== undefined ? name : current.name;
  const nextDesc = description !== undefined ? description : current.description;
  await db.run(
    'UPDATE categories SET name = ?, description = ?, updated_at = ? WHERE id = ?',
    nextName,
    nextDesc,
    new Date(),
    id
  );
  if (name !== undefined && name !== current.name) {
    // Giữ cột text products.category đồng bộ với tên danh mục mới.
    await db.run('UPDATE products SET category = ? WHERE category_id = ?', nextName, id);
  }
};

export const countProductsInCategory = async (db, id) => {
  const row = await db.get(
    'SELECT COUNT(*) AS total FROM products WHERE category_id = ?',
    id
  );
  return Number(row?.total ?? 0);
};

export const deleteCategoryRow = async (db, id) => {
  await db.run('DELETE FROM categories WHERE id = ?', id);
};
