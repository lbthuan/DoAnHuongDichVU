/**
 * Repository danh mục: chi nhánh, sản phẩm, tồn kho.
 * Chỉ chứa câu SQL — không xử lý nghiệp vụ (phần đó ở services/).
 */
import { INVENTORY_SELECT, mapBranch, mapInventory, mapProduct } from '../db/rows.mjs';
import { newId } from '../utils/ids.mjs';

/* ------------------------------- Chi nhánh ------------------------------- */

export const listBranches = async (db) =>
  (await db.all('SELECT * FROM branches ORDER BY id')).map(mapBranch);

export const listBranchesByIds = async (db, branchIds) => {
  if (branchIds.length === 0) return [];
  const placeholders = branchIds.map(() => '?').join(', ');
  return (
    await db.all(`SELECT * FROM branches WHERE id IN (${placeholders}) ORDER BY id`, ...branchIds)
  ).map(mapBranch);
};

export const findBranch = async (db, branchId) => {
  const row = await db.get('SELECT * FROM branches WHERE id = ?', branchId);
  return row ? mapBranch(row) : null;
};

/* ------------------------------- Sản phẩm -------------------------------- */

export const listProducts = async (db) =>
  (await db.all('SELECT * FROM products ORDER BY sku')).map(mapProduct);

export const findProduct = async (db, sku) => {
  const row = await db.get('SELECT * FROM products WHERE sku = ?', sku);
  return row ? mapProduct(row) : null;
};

export const findProductByName = async (db, name) => {
  const row = await db.get('SELECT * FROM products WHERE name = ?', name);
  return row ? mapProduct(row) : null;
};

export const findProductByBarcode = async (db, barcode) => {
  const row = await db.get('SELECT * FROM products WHERE barcode = ?', barcode);
  return row ? mapProduct(row) : null;
};

export const findProductStatusByBarcode = async (db, barcode) => {
  const row = await db.get(
    "SELECT COALESCE(status, N'ACTIVE') AS status FROM products WHERE barcode = ?",
    barcode
  );
  return row ? row.status : null;
};

export const findProductImageBySku = async (db, sku) => {
  const row = await db.get(
    'SELECT image_mime_type, image_base64 FROM products WHERE sku = ?',
    sku
  );
  return row?.image_base64
    ? { mimeType: row.image_mime_type || 'image/jpeg', base64: row.image_base64 }
    : null;
};

export const insertProduct = async (db, product) =>
  db.run(
    `INSERT INTO products
       (sku, name, category, category_id, unit, price, cost_price, barcode, capacity_weight,
        appearance_description, image_mime_type, image_base64, min_threshold, image_file)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    product.sku,
    product.name,
    product.category,
    product.categoryId ?? null,
    product.unit,
    product.price,
    product.costPrice ?? null,
    product.barcode ?? null,
    product.capacityWeight ?? null,
    product.appearanceDescription ?? null,
    product.imageMimeType ?? null,
    product.imageBase64 ?? null,
    product.minThreshold ?? 10,
    `${product.sku.toLowerCase()}.jpg`
  );

/** Đổi giá bán = cập nhật giá ở danh mục sản phẩm (mọi chi nhánh dùng chung). */
export const updateProductPrice = async (db, sku, price) =>
  (await db.run('UPDATE products SET price = ? WHERE sku = ?', price, sku)).changes;

export const updateProductDetails = async (db, sku, product) => {
  const imageSql = product.imageBase64
    ? ', image_mime_type = ?, image_base64 = ?'
    : '';
  const values = [
    product.name,
    product.category,
    product.categoryId ?? null,
    product.unit,
    product.barcode || null,
    product.capacityWeight || null,
    product.appearanceDescription || null,
    product.minThreshold,
  ];
  if (product.imageBase64) values.push(product.imageMimeType, product.imageBase64);
  values.push(sku);
  return (await db.run(
    `UPDATE products SET name = ?, category = ?, category_id = ?, unit = ?, barcode = ?, capacity_weight = ?,
       appearance_description = ?, min_threshold = ?${imageSql} WHERE sku = ?`,
    ...values
  )).changes;
};

export const updateProductCostPrice = async (db, sku, costPrice) =>
  (await db.run('UPDATE products SET cost_price = ? WHERE sku = ?', costPrice, sku)).changes;

/* ------------------------------- Tồn kho --------------------------------- */

export const listInventory = async (db, branchId) => {
  const rows = branchId
    ? await db.all(`${INVENTORY_SELECT} WHERE i.branch_id = ? ORDER BY i.sku`, branchId)
    : await db.all(`${INVENTORY_SELECT} ORDER BY i.sku`);
  return rows.map(mapInventory);
};

export const findInventoryById = async (db, branchId, itemId) => {
  const row = await db.get(
    `${INVENTORY_SELECT} WHERE i.branch_id = ? AND i.id = ?`,
    branchId,
    itemId
  );
  return row ? mapInventory(row) : null;
};

export const findInventoryAnyById = async (db, itemId) => {
  const row = await db.get(`${INVENTORY_SELECT} WHERE i.id = ?`, itemId);
  return row ? mapInventory(row) : null;
};

export const findInventoryBySku = async (db, branchId, sku) => {
  const row = await db.get(
    `${INVENTORY_SELECT} WHERE i.branch_id = ? AND i.sku = ?`,
    branchId,
    sku
  );
  return row ? mapInventory(row) : null;
};

export const createInventoryRow = async (db, { branchId, sku, quantity = 0 }) => {
  const id = newId('i');
  await db.run(
    'INSERT INTO inventory (id, branch_id, sku, quantity, updated_at) VALUES (?, ?, ?, ?, ?)',
    id,
    branchId,
    sku,
    quantity,
    new Date()
  );
  return id;
};

/** Cộng tồn: có dòng rồi thì cộng, chưa có thì tạo dòng mới. */
export const addStock = async (db, { branchId, sku, quantity }) => {
  const existing = await findInventoryBySku(db, branchId, sku);
  if (existing) {
    await db.run(
      'UPDATE inventory SET quantity = quantity + ?, updated_at = ? WHERE id = ?',
      quantity,
      new Date(),
      existing.id
    );
    return findInventoryBySku(db, branchId, sku);
  }
  const id = await createInventoryRow(db, { branchId, sku, quantity });
  return findInventoryAnyById(db, id);
};

/** Trừ tồn của đúng dòng tồn kho, không cho âm (kẹp >= 0). */
export const subtractStock = async (db, itemId, quantity) => {
  return db.run(
    `UPDATE inventory SET quantity = quantity - ?, updated_at = ?
     WHERE id = ? AND quantity >= ?`,
    quantity, new Date(), itemId, quantity
  );
};

export const countLowStock = async (db) => {
  const row = await db.get(
    `SELECT COUNT(*) AS total
     FROM inventory i JOIN products p ON p.sku = i.sku
     WHERE i.quantity <= p.min_threshold`
  );
  return row.total;
};

export const countProducts = async (db) => {
  const row = await db.get('SELECT COUNT(*) AS total FROM products');
  return row.total;
};
