/**
 * Repository danh mục: chi nhánh, sản phẩm, tồn kho.
 * Chỉ chứa câu SQL — không xử lý nghiệp vụ (phần đó ở services/).
 */
import { INVENTORY_SELECT, mapBranch, mapInventory, mapProduct } from '../db/rows.mjs';
import { newId } from '../utils/ids.mjs';
import { callInternalService } from '../v1/httpClient.mjs';
import {
  fetchInternalProductsList,
  fetchInternalProductsMap,
  fetchInternalStoresList,
  isSeparatedSoaDb,
} from '../v1/crossServiceLookup.mjs';

const INVENTORY_ONLY_SELECT = `
  SELECT i.id, i.branch_id, i.sku, i.quantity, i.updated_at,
         latest_import.import_price AS last_import_price
  FROM inventory i
  OUTER APPLY (
    SELECT TOP 1 sti.import_price
    FROM stock_transfer_items sti
    JOIN stock_transfers st ON st.id = sti.transfer_id
    WHERE sti.item_id = i.id
      AND sti.import_price IS NOT NULL
      AND st.type = N'IMPORT'
      AND st.status = N'RECEIVED'
    ORDER BY st.created_at DESC, sti.id DESC, st.id DESC
  ) latest_import
`;

const mergeInventoryWithProduct = (row, productsMap) => {
  const product = productsMap.get(row.sku);
  if (!product) {
    return {
      ...row,
      name: row.sku,
      unit: '',
      price: 0,
      category: '',
      min_threshold: 0,
      barcode: null,
      capacity_weight: null,
      appearance_description: null,
    };
  }
  return {
    ...row,
    name: product.name,
    unit: product.unit,
    price: product.price,
    category: product.category,
    min_threshold: product.minThreshold,
    barcode: product.barcode,
    capacity_weight: product.capacityWeight,
    appearance_description: product.appearanceDescription,
  };
};

/* ------------------------------- Chi nhánh ------------------------------- */

export const listBranches = async (db) => {
  if (isSeparatedSoaDb(db, 'StoreIdentityDB')) {
    return (await fetchInternalStoresList()).map((s) => ({
      id: s.id,
      name: s.name,
      address: s.address,
      isMainBranch: s.isMainBranch,
    }));
  }
  return (await db.all('SELECT * FROM branches ORDER BY id')).map(mapBranch);
};

export const listBranchesByIds = async (db, branchIds) => {
  if (branchIds.length === 0) return [];
  if (isSeparatedSoaDb(db, 'StoreIdentityDB')) {
    const idSet = new Set(branchIds);
    return (await listBranches(db)).filter((b) => idSet.has(b.id));
  }
  const placeholders = branchIds.map(() => '?').join(', ');
  return (
    await db.all(`SELECT * FROM branches WHERE id IN (${placeholders}) ORDER BY id`, ...branchIds)
  ).map(mapBranch);
};

export const findBranch = async (db, branchId) => {
  if (isSeparatedSoaDb(db, 'StoreIdentityDB')) {
    return (await listBranches(db)).find((b) => b.id === branchId) ?? null;
  }
  const row = await db.get('SELECT * FROM branches WHERE id = ?', branchId);
  return row ? mapBranch(row) : null;
};

/* ------------------------------- Sản phẩm -------------------------------- */

const toLegacyProduct = (p) => ({
  sku: p.sku,
  name: p.name,
  category: p.category,
  unit: p.unit,
  price: p.price,
  ...(p.barcode ? { barcode: p.barcode } : {}),
  ...(p.capacityWeight ? { capacityWeight: p.capacityWeight } : {}),
  ...(p.appearanceDescription ? { appearanceDescription: p.appearanceDescription } : {}),
  minThreshold: p.minThreshold,
  imageFile: p.imageFile,
});

export const listProducts = async (db) => {
  if (isSeparatedSoaDb(db, 'StoreCatalogDB')) {
    return (await fetchInternalProductsList()).map(toLegacyProduct);
  }
  return (await db.all('SELECT * FROM products ORDER BY sku')).map(mapProduct);
};

export const findProduct = async (db, sku) => {
  if (isSeparatedSoaDb(db, 'StoreCatalogDB')) {
    const p = (await fetchInternalProductsList()).find((item) => item.sku === sku);
    return p ? toLegacyProduct(p) : null;
  }
  const row = await db.get('SELECT * FROM products WHERE sku = ?', sku);
  return row ? mapProduct(row) : null;
};

export const findProductByName = async (db, name) => {
  if (isSeparatedSoaDb(db, 'StoreCatalogDB')) {
    const p = (await fetchInternalProductsList()).find((item) => item.name === name);
    return p ? toLegacyProduct(p) : null;
  }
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

export const updateProductCostPrice = async (db, sku, costPrice) => {
  if (isSeparatedSoaDb(db, 'StoreCatalogDB')) {
    await callInternalService({
      service: 'catalog',
      method: 'PATCH',
      path: `/internal/products/${encodeURIComponent(sku)}/cost-price`,
      body: { costPrice },
      caller: db?.databaseName || 'inventory-service',
    });
    return 1;
  }
  return (await db.run('UPDATE products SET cost_price = ? WHERE sku = ?', costPrice, sku)).changes;
};

/* ------------------------------- Tồn kho --------------------------------- */

export const listInventory = async (db, branchId) => {
  if (isSeparatedSoaDb(db, 'StoreCatalogDB')) {
    const [rows, productsMap] = await Promise.all([
      branchId
        ? db.all(`${INVENTORY_ONLY_SELECT} WHERE i.branch_id = ? ORDER BY i.sku`, branchId)
        : db.all(`${INVENTORY_ONLY_SELECT} ORDER BY i.sku`),
      fetchInternalProductsMap(),
    ]);
    return rows.map((row) => mapInventory(mergeInventoryWithProduct(row, productsMap)));
  }
  const rows = branchId
    ? await db.all(`${INVENTORY_SELECT} WHERE i.branch_id = ? ORDER BY i.sku`, branchId)
    : await db.all(`${INVENTORY_SELECT} ORDER BY i.sku`);
  return rows.map(mapInventory);
};

export const findInventoryById = async (db, branchId, itemId) => {
  if (isSeparatedSoaDb(db, 'StoreCatalogDB')) {
    const [row, productsMap] = await Promise.all([
      db.get(`${INVENTORY_ONLY_SELECT} WHERE i.branch_id = ? AND i.id = ?`, branchId, itemId),
      fetchInternalProductsMap(),
    ]);
    return row ? mapInventory(mergeInventoryWithProduct(row, productsMap)) : null;
  }
  const row = await db.get(
    `${INVENTORY_SELECT} WHERE i.branch_id = ? AND i.id = ?`,
    branchId,
    itemId
  );
  return row ? mapInventory(row) : null;
};

export const findInventoryAnyById = async (db, itemId) => {
  if (isSeparatedSoaDb(db, 'StoreCatalogDB')) {
    const [row, productsMap] = await Promise.all([
      db.get(`${INVENTORY_ONLY_SELECT} WHERE i.id = ?`, itemId),
      fetchInternalProductsMap(),
    ]);
    return row ? mapInventory(mergeInventoryWithProduct(row, productsMap)) : null;
  }
  const row = await db.get(`${INVENTORY_SELECT} WHERE i.id = ?`, itemId);
  return row ? mapInventory(row) : null;
};

export const findInventoryBySku = async (db, branchId, sku) => {
  if (isSeparatedSoaDb(db, 'StoreCatalogDB')) {
    const [row, productsMap] = await Promise.all([
      db.get(`${INVENTORY_ONLY_SELECT} WHERE i.branch_id = ? AND i.sku = ?`, branchId, sku),
      fetchInternalProductsMap(),
    ]);
    return row ? mapInventory(mergeInventoryWithProduct(row, productsMap)) : null;
  }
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
  if (isSeparatedSoaDb(db, 'StoreCatalogDB')) {
    const [rows, productsMap] = await Promise.all([
      db.all('SELECT sku, quantity FROM inventory'),
      fetchInternalProductsMap(),
    ]);
    return rows.filter((row) => {
      const p = productsMap.get(row.sku);
      return p && Number(row.quantity) <= Number(p.minThreshold);
    }).length;
  }
  const row = await db.get(
    `SELECT COUNT(*) AS total
     FROM inventory i JOIN products p ON p.sku = i.sku
     WHERE i.quantity <= p.min_threshold`
  );
  return row.total;
};

export const countProducts = async (db) => {
  if (isSeparatedSoaDb(db, 'StoreCatalogDB')) {
    return (await fetchInternalProductsList()).length;
  }
  const row = await db.get('SELECT COUNT(*) AS total FROM products');
  return row.total;
};
