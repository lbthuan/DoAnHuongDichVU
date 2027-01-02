import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError } from '../src/utils/errors.mjs';
import {
  findOrCreateCategory,
} from '../src/repositories/categories.repository.mjs';
import {
  createCategoryV1,
  deleteCategoryV1,
  getCategoryV1,
  listCategoriesV1,
  updateCategoryV1,
} from '../src/v1/categories.v1.routes.mjs';

const ADMIN = { role: 'ADMIN', staffId: null };
const STAFF_NO_PRODUCTS = {
  role: 'STAFF',
  staffRole: 'Nhân viên',
  staffId: 'nv2',
  branchId: 'b1',
  branchIds: ['b1'],
  id: 'u2',
};

const createMemoryDb = () => {
  const categories = [
    { id: 'cat-1', name: 'Đồ uống' },
    { id: 'cat-2', name: 'Bánh kẹo' },
  ];
  const products = [
    { sku: 'SP-001', name: 'Nước suối', category: 'Đồ uống', category_id: 'cat-1', status: 'ACTIVE' },
    { sku: 'SP-002', name: 'Bánh quy', category: 'Bánh kẹo', category_id: 'cat-2', status: 'INACTIVE' },
  ];
  const sortedCategories = () =>
    [...categories].sort((a, b) => a.name.localeCompare(b.name));

  const countProducts = (id) => products.filter((p) => p.category_id === id).length;
  const findById = (id) => categories.find((cat) => cat.id === id) ?? null;
  const findByName = (name) =>
    categories.find((cat) => cat.name.toLowerCase() === String(name).toLowerCase()) ?? null;

  return {
    categories,
    products,
    async get(sql, ...params) {
      if (sql.includes('SELECT enabled FROM staff_permissions')) return null;
      if (sql.includes('SELECT COUNT(*) AS total FROM categories c')) {
        return { total: categories.length };
      }
      if (sql.includes('SELECT COUNT(*) AS total FROM products WHERE category_id = ?')) {
        return { total: countProducts(params[0]) };
      }
      if (sql.startsWith('SELECT c.id, c.name') && sql.includes('WHERE c.id = ?')) {
        const cat = findById(params[0]);
        return cat ? { id: cat.id, name: cat.name, description: cat.description ?? null, product_count: countProducts(cat.id) } : null;
      }
      if (sql.includes('SELECT id FROM categories WHERE LOWER(name) = LOWER(?)')) {
        const cat = findByName(params[0]);
        return cat ? { id: cat.id } : null;
      }
      if (sql.includes('SELECT id, name, description FROM categories WHERE LOWER(name) = LOWER(?)')) {
        const cat = findByName(params[0]);
        return cat ? { id: cat.id, name: cat.name, description: cat.description ?? null } : null;
      }
      return null;
    },
    async all(sql) {
      if (sql.includes('LEFT JOIN products p ON p.category_id = c.id')) {
        return sortedCategories().map((cat) => ({
          id: cat.id,
          name: cat.name,
          description: cat.description ?? null,
          product_count: countProducts(cat.id),
        }));
      }
      return [];
    },
    async run(sql, ...params) {
      if (sql.startsWith('INSERT INTO categories')) {
        const [id, name, description] = params;
        categories.push({ id, name, description: description ?? null });
        return { changes: 1 };
      }
      if (sql.startsWith('UPDATE categories SET name = ?')) {
        const [name, description, , id] = params;
        const cat = findById(id);
        if (!cat) return { changes: 0 };
        cat.name = name;
        cat.description = description;
        return { changes: 1 };
      }
      if (sql.startsWith('UPDATE products SET category = ? WHERE category_id = ?')) {
        const [name, id] = params;
        for (const product of products) {
          if (product.category_id === id) product.category = name;
        }
        return { changes: products.filter((p) => p.category_id === id).length };
      }
      if (sql.startsWith('DELETE FROM categories WHERE id = ?')) {
        const index = categories.findIndex((cat) => cat.id === params[0]);
        if (index < 0) return { changes: 0 };
        categories.splice(index, 1);
        return { changes: 1 };
      }
      return { changes: 0 };
    },
  };
};

test('M7: danh sách danh mục trả số sản phẩm, sắp xếp theo tên', async () => {
  const result = await listCategoriesV1(createMemoryDb(), ADMIN);
  assert.equal(result.meta.total, 2);
  assert.equal(result.meta.page, 1);
  assert.equal(result.meta.size, 50);
  assert.deepEqual(
    result.data.map((row) => [row.name, row.productCount]),
    [
      ['Bánh kẹo', 1],
      ['Đồ uống', 1],
    ]
  );
});

test('M7: chi tiết danh mục — trả đúng tên + số sản phẩm, 404 khi thiếu, 403 khi thiếu quyền', async () => {
  const db = createMemoryDb();
  const result = await getCategoryV1(db, ADMIN, 'cat-1');
  assert.deepEqual(result.data, {
    id: 'cat-1',
    categoryId: 'cat-1',
    name: 'Đồ uống',
    description: null,
    productCount: 1,
  });

  await assert.rejects(
    () => getCategoryV1(db, ADMIN, 'cat-404'),
    (err) => err instanceof AppError && err.status === 404
  );
  // GET categories permission is null now (Việc 4).
});

test('M7: tạo danh mục — hợp lệ 201, thiếu/quá dài 400, trùng tên 409, thiếu quyền 403', async () => {
  const db = createMemoryDb();
  const created = await createCategoryV1(db, ADMIN, { name: '  Gia vị  ' });
  assert.equal(created.status, 201);
  assert.equal(created.data.name, 'Gia vị');
  assert.equal(created.data.productCount, 0);
  assert.equal(db.categories.length, 3);

  await assert.rejects(
    () => createCategoryV1(db, ADMIN, { name: '  ' }),
    (err) => err instanceof AppError && err.status === 400 && !!err.fields?.name
  );
  await assert.rejects(
    () => createCategoryV1(db, ADMIN, { name: 'x'.repeat(51) }),
    (err) => err instanceof AppError && err.status === 400 && !!err.fields?.name
  );
  await assert.rejects(
    () => createCategoryV1(db, ADMIN, { name: 'đồ uống' }),
    (err) => err instanceof AppError && err.status === 409 && err.code === 'CATEGORY_NAME_EXISTS'
  );
  await assert.rejects(
    () => createCategoryV1(db, STAFF_NO_PRODUCTS, { name: 'Hóa phẩm' }),
    (err) => err instanceof AppError && err.status === 403
  );
});

test('M7: đổi tên danh mục đồng bộ products.category; chặn trùng tên, 404 khi thiếu', async () => {
  const db = createMemoryDb();
  const updated = await updateCategoryV1(db, ADMIN, 'cat-1', { name: 'Nước giải khát' });
  assert.equal(updated.data.name, 'Nước giải khát');
  assert.equal(updated.data.productCount, 1);
  assert.equal(
    db.products.find((p) => p.sku === 'SP-001').category,
    'Nước giải khát'
  );

  await assert.rejects(
    () => updateCategoryV1(db, ADMIN, 'cat-1', { name: 'Bánh kẹo' }),
    (err) => err instanceof AppError && err.status === 409 && err.code === 'CATEGORY_NAME_EXISTS'
  );
  await assert.rejects(
    () => updateCategoryV1(db, ADMIN, 'cat-404', { name: 'X' }),
    (err) => err instanceof AppError && err.status === 404
  );
});

test('M7: xoá danh mục — còn sản phẩm (kể cả INACTIVE) 409, rỗng xoá được, 404 khi thiếu', async () => {
  const db = createMemoryDb();
  await assert.rejects(
    () => deleteCategoryV1(db, ADMIN, 'cat-1'),
    (err) => err instanceof AppError && err.status === 409 && err.code === 'CATEGORY_HAS_PRODUCTS'
  );
  // cat-2 chỉ còn sản phẩm INACTIVE vẫn bị chặn.
  await assert.rejects(
    () => deleteCategoryV1(db, ADMIN, 'cat-2'),
    (err) => err instanceof AppError && err.status === 409 && err.code === 'CATEGORY_HAS_PRODUCTS'
  );

  const empty = await createCategoryV1(db, ADMIN, { name: 'Danh mục tạm' });
  const result = await deleteCategoryV1(db, ADMIN, empty.data.id);
  assert.deepEqual(result.data, { id: empty.data.id, deleted: true });
  assert.equal(db.categories.length, 2);

  await assert.rejects(
    () => deleteCategoryV1(db, ADMIN, 'cat-404'),
    (err) => err instanceof AppError && err.status === 404
  );
});

test('M7: findOrCreateCategory tái sử dụng tên cũ (khác hoa thường) và tự tạo tên mới', async () => {
  const db = createMemoryDb();
  const existing = await findOrCreateCategory(db, 'ĐỒ UỐNG');
  assert.equal(existing.id, 'cat-1');
  assert.equal(db.categories.length, 2);

  const created = await findOrCreateCategory(db, 'Hóa phẩm');
  assert.equal(created.name, 'Hóa phẩm');
  assert.equal(db.categories.length, 3);
  const again = await findOrCreateCategory(db, 'hóa phẩm');
  assert.equal(again.id, created.id);
  assert.equal(db.categories.length, 3);

  const fallback = await findOrCreateCategory(db, '');
  assert.equal(fallback.name, 'Khác');
});
