import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import { createRouter } from '../src/http/router.mjs';
import { AppError } from '../src/utils/errors.mjs';
import { findByBarcode } from '../src/services/inventory.service.mjs';
import {
  createProductV1,
  deleteProductV1,
  registerCatalogV1Routes,
  replaceProductV1,
  updateProductStatusV1,
  updateProductV1,
  validateNewProduct,
  validateProductUpdate,
} from '../src/v1/catalog.v1.routes.mjs';

const ADMIN = { role: 'ADMIN', staffId: null };

const createMemoryDb = () => {
  const categories = [{ id: 'cat-1', name: 'Đồ uống' }];
  const rows = [
    {
      sku: 'SP-001',
      name: 'Nước suối Aquafina 500ml',
      category: 'Đồ uống',
      unit: 'chai',
      price: 8000,
      cost_price: 6000,
      barcode: '8934683014011',
      capacity_weight: null,
      appearance_description: null,
      image_file: 'sp-001.jpg',
      min_threshold: 12,
      status: 'ACTIVE',
      category_id: 'cat-1',
    },
  ];

  const findSku = (sku) => rows.find((row) => row.sku === sku) ?? null;
  const findBarcode = (barcode) =>
    rows.find((row) => row.barcode && row.barcode === barcode) ?? null;

  const findCategoryByName = (name) =>
    categories.find((cat) => cat.name.toLowerCase() === String(name).toLowerCase()) ?? null;

  return {
    rows,
    categories,
    async all() {
      return [];
    },
    async get(sql, ...params) {
      if (sql.includes('SELECT id, name FROM categories WHERE LOWER(name) = LOWER(?)')) {
        return findCategoryByName(params[0]);
      }
      if (sql.includes('FROM products WHERE sku = ?')) return findSku(params[0]);
      if (sql.includes('WHERE sku = ?') && sql.startsWith('SELECT sku FROM products')) {
        return findSku(params[0]);
      }
      if (sql.includes('SELECT sku FROM products WHERE barcode = ? AND sku <> ?')) {
        const row = findBarcode(params[0]);
        return row && row.sku !== params[1] ? row : null;
      }
      if (sql.includes('SELECT sku FROM products WHERE barcode = ?')) {
        return findBarcode(params[0]);
      }
      if (sql.includes('SELECT COALESCE(status')) {
        const row = findBarcode(params[0]);
        return row ? { status: row.status } : null;
      }
      if (sql.includes('SELECT * FROM products WHERE barcode = ?')) {
        return findBarcode(params[0]);
      }
      return null;
    },
    async run(sql, ...params) {
      if (sql.startsWith('INSERT INTO categories')) {
        const [id, name] = params;
        categories.push({ id, name });
        return { changes: 1 };
      }
      if (sql.startsWith('INSERT INTO products')) {
        const [
          sku,
          name,
          category,
          categoryId,
          unit,
          price,
          costPrice,
          barcode,
          capacityWeight,
          appearanceDescription,
          imageMimeType,
          imageBase64,
          minThreshold,
          imageFile,
        ] = params;
        rows.push({
          sku,
          name,
          category,
          category_id: categoryId,
          unit,
          price,
          cost_price: costPrice,
          barcode,
          capacity_weight: capacityWeight,
          appearance_description: appearanceDescription,
          image_mime_type: imageMimeType,
          image_base64: imageBase64,
          min_threshold: minThreshold,
          image_file: imageFile,
          status: 'ACTIVE',
        });
        return { changes: 1 };
      }
      if (sql.startsWith('UPDATE products SET status = ?')) {
        const [status, sku] = params;
        const row = findSku(sku);
        if (!row) return { changes: 0 };
        row.status = status;
        return { changes: 1 };
      }
      if (sql.startsWith('UPDATE products SET name = ?')) {
        const hasImage = sql.includes('image_mime_type = ?');
        const [name, category, categoryId, unit, barcode, capacityWeight, appearanceDescription, minThreshold] = params;
        const sku = params[hasImage ? 10 : 8];
        const row = findSku(sku);
        if (!row) return { changes: 0 };
        Object.assign(row, {
          name,
          category,
          category_id: categoryId,
          unit,
          barcode,
          capacity_weight: capacityWeight,
          appearance_description: appearanceDescription,
          min_threshold: minThreshold,
        });
        if (hasImage) {
          row.image_mime_type = params[8];
          row.image_base64 = params[9];
        }
        return { changes: 1 };
      }
      if (sql.startsWith('UPDATE products SET cost_price = ?')) {
        const [costPrice, sku] = params;
        const row = findSku(sku);
        if (!row) return { changes: 0 };
        row.cost_price = costPrice;
        return { changes: 1 };
      }
      if (sql.startsWith('UPDATE products SET price = ?')) {
        const [price, sku] = params;
        const row = findSku(sku);
        if (!row) return { changes: 0 };
        row.price = price;
        return { changes: 1 };
      }
      if (sql.startsWith('DELETE FROM products WHERE sku = ?')) {
        const index = rows.findIndex((row) => row.sku === params[0]);
        if (index < 0) return { changes: 0 };
        rows.splice(index, 1);
        return { changes: 1 };
      }
      return { changes: 0 };
    },
  };
};

const NEW_PRODUCT = {
  sku: 'SP-100',
  name: 'Trà đào hộp 330ml',
  category: 'Đồ uống',
  unit: 'lon',
  price: 15000,
  barcode: '8936000000100',
  minThreshold: 15,
};

test('M6: tạo sản phẩm hợp lệ, mặc định ACTIVE, chuẩn hoá khoảng trắng', async () => {
  const db = createMemoryDb();
  const created = await createProductV1(db, ADMIN, {
    ...NEW_PRODUCT,
    sku: '  SP-100  ',
    name: '  Trà đào hộp 330ml  ',
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.sku, 'SP-100');
  assert.equal(created.data.name, 'Trà đào hộp 330ml');
  assert.equal(created.data.status, 'ACTIVE');
  assert.equal(created.data.sellingPrice, 15000);
  assert.equal(created.data.minThreshold, 15);
  assert.equal(db.rows.length, 2);
});

test('M6: POST /api/v1/products nhận alias sellingPrice, imageUrl (data URL), status', async () => {
  const db = createMemoryDb();
  const imageBase64 = Buffer.from('fake-jpeg').toString('base64');
  const created = await createProductV1(db, ADMIN, {
    sku: 'SP-ALIAS',
    name: 'Trà chanh',
    category: 'Đồ uống',
    unit: 'ly',
    sellingPrice: 22000,
    status: 'INACTIVE',
    imageUrl: `data:image/jpeg;base64,${imageBase64}`,
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.price, 22000);
  assert.equal(created.data.sellingPrice, 22000);
  assert.equal(created.data.status, 'INACTIVE');
  const row = db.rows.find((item) => item.sku === 'SP-ALIAS');
  assert.equal(row.price, 22000);
  assert.equal(row.status, 'INACTIVE');
  assert.equal(row.image_mime_type, 'image/jpeg');
  assert.equal(row.image_base64, imageBase64);
});

test('M6: POST /api/v1/products alias sai — status/imageUrl lỗi 400, sellingPrice không ưu tiên hơn price', async () => {
  const db = createMemoryDb();
  await assert.rejects(
    () =>
      createProductV1(db, ADMIN, {
        sku: 'SP-BAD-ALIAS',
        name: 'Nước ngọt',
        category: 'Đồ uống',
        unit: 'lon',
        sellingPrice: 10000,
        status: 'DELETED',
      }),
    (err) => err instanceof AppError && err.status === 400 && !!err.fields?.status
  );
  await assert.rejects(
    () =>
      createProductV1(db, ADMIN, {
        sku: 'SP-BAD-IMAGE',
        name: 'Nước ngọt',
        category: 'Đồ uống',
        unit: 'lon',
        sellingPrice: 10000,
        imageUrl: 'data:image/gif;base64,AAAA',
      }),
    (err) => err instanceof AppError && err.status === 400 && !!err.fields?.imageUrl
  );

  const created = await createProductV1(db, ADMIN, {
    sku: 'SP-BOTH-PRICE',
    name: 'Nước ngọt',
    category: 'Đồ uống',
    unit: 'lon',
    price: 12000,
    sellingPrice: 15000,
  });
  assert.equal(created.data.price, 12000);
  assert.equal(created.data.status, 'ACTIVE');
});

test('M8/PUT: nhận alias sellingPrice, status, imageUrl (data URL) khi sửa sản phẩm', async () => {
  const db = createMemoryDb();
  const imageBase64 = Buffer.from('fake-png').toString('base64');
  const updated = await updateProductV1(db, ADMIN, 'SP-001', {
    name: 'Nước suối Aquafina 500ml',
    category: 'Đồ uống',
    unit: 'chai',
    sellingPrice: 9500,
    status: 'INACTIVE',
    imageUrl: `data:image/png;base64,${imageBase64}`,
  });
  assert.equal(updated.data.price, 9500);
  assert.equal(updated.data.sellingPrice, 9500);
  assert.equal(updated.data.status, 'INACTIVE');
  const row = db.rows.find((item) => item.sku === 'SP-001');
  assert.equal(row.price, 9500);
  assert.equal(row.status, 'INACTIVE');
  assert.equal(row.image_mime_type, 'image/png');
  assert.equal(row.image_base64, imageBase64);

  // URL ảnh thường được chấp nhận, không báo lỗi và giữ ảnh hiện có.
  const again = await updateProductV1(db, ADMIN, 'SP-001', {
    name: 'Nước suối Aquafina 500ml',
    category: 'Đồ uống',
    unit: 'chai',
    imageUrl: '/api/products/SP-001/image',
  });
  assert.equal(again.data.status, 'INACTIVE');
  assert.equal(row.image_base64, imageBase64);

  await assert.rejects(
    () =>
      updateProductV1(db, ADMIN, 'SP-001', {
        name: 'Nước suối Aquafina 500ml',
        category: 'Đồ uống',
        unit: 'chai',
        status: 'DELETED',
      }),
    (err) => err instanceof AppError && err.status === 400 && !!err.fields?.status
  );
});

test('M6: tạo sản phẩm thiếu/sai trường bị 400 kèm fields', async () => {
  const db = createMemoryDb();
  await assert.rejects(
    () => createProductV1(db, ADMIN, { sku: '', name: '', price: -1, minThreshold: 1.5 }),
    (err) =>
      err instanceof AppError &&
      err.status === 400 &&
      !!err.fields?.sku &&
      !!err.fields?.name &&
      !!err.fields?.category &&
      !!err.fields?.unit &&
      !!err.fields?.price &&
      !!err.fields?.minThreshold
  );
  assert.throws(
    () => validateNewProduct({ ...NEW_PRODUCT, sku: 'SP 100!' }),
    (err) => err instanceof AppError && err.status === 400 && !!err.fields?.sku
  );
});

test('M6: trùng SKU hoặc trùng barcode bị chặn 409', async () => {
  const db = createMemoryDb();
  await assert.rejects(
    () => createProductV1(db, ADMIN, { ...NEW_PRODUCT, sku: 'SP-001' }),
    (err) => err instanceof AppError && err.status === 409 && err.code === 'SKU_ALREADY_EXISTS'
  );
  await assert.rejects(
    () =>
      createProductV1(db, ADMIN, {
        ...NEW_PRODUCT,
        barcode: '8934683014011',
      }),
    (err) =>
      err instanceof AppError && err.status === 409 && err.code === 'BARCODE_ALREADY_EXISTS'
  );
});

test('M6: ngừng bán rồi bán lại; trạng thái sai 400, SKU không tồn tại 404', async () => {
  const db = createMemoryDb();
  const stopped = await updateProductStatusV1(db, ADMIN, 'SP-001', { status: 'INACTIVE' });
  assert.equal(stopped.data.status, 'INACTIVE');

  const active = await updateProductStatusV1(db, ADMIN, 'SP-001', { status: 'ACTIVE' });
  assert.equal(active.data.status, 'ACTIVE');

  await assert.rejects(
    () => updateProductStatusV1(db, ADMIN, 'SP-001', { status: 'DELETED' }),
    (err) => err instanceof AppError && err.status === 400
  );
  await assert.rejects(
    () => updateProductStatusV1(db, ADMIN, 'SP-404', { status: 'INACTIVE' }),
    (err) => err instanceof AppError && err.status === 404
  );
});

test('M8: sửa thông tin sản phẩm hợp lệ, giữ nguyên SKU và cập nhật giá', async () => {
  const db = createMemoryDb();
  const updated = await updateProductV1(db, ADMIN, 'SP-001', {
    name: '  Nước suối Aquafina 500ml mới  ',
    category: 'Đồ uống',
    unit: 'chai',
    barcode: '8934683014999',
    minThreshold: 20,
    costPrice: 6500,
    price: 9000,
  });
  assert.equal(updated.data.sku, 'SP-001');
  assert.equal(updated.data.name, 'Nước suối Aquafina 500ml mới');
  assert.equal(updated.data.barcode, '8934683014999');
  assert.equal(updated.data.minThreshold, 20);
  assert.equal(updated.data.costPrice, 6500);
  assert.equal(updated.data.price, 9000);
  assert.equal(updated.data.status, 'ACTIVE');
});

test('M8: sửa sản phẩm thiếu/sai trường bị 400, SKU không tồn tại 404', async () => {
  const db = createMemoryDb();
  await assert.rejects(
    () => updateProductV1(db, ADMIN, 'SP-001', { name: '', category: '', unit: '', minThreshold: -1 }),
    (err) =>
      err instanceof AppError &&
      err.status === 400 &&
      !!err.fields?.name &&
      !!err.fields?.category &&
      !!err.fields?.unit &&
      !!err.fields?.minThreshold
  );
  assert.throws(
    () => validateProductUpdate({ name: 'A', category: 'B', unit: 'C', price: 'abc' }),
    (err) => err instanceof AppError && err.status === 400 && !!err.fields?.price
  );
  await assert.rejects(
    () => updateProductV1(db, ADMIN, 'SP-404', { name: 'A', category: 'B', unit: 'C' }),
    (err) => err instanceof AppError && err.status === 404
  );
});

test('M8: sửa sản phẩm trùng barcode với sản phẩm khác bị chặn 409', async () => {
  const db = createMemoryDb();
  db.rows.push({
    sku: 'SP-002',
    name: 'Trà xanh',
    category: 'Đồ uống',
    unit: 'chai',
    price: 10000,
    barcode: '8934683014022',
    min_threshold: 5,
    status: 'ACTIVE',
    category_id: 'cat-1',
  });
  await assert.rejects(
    () =>
      updateProductV1(db, ADMIN, 'SP-002', {
        name: 'Trà xanh',
        category: 'Đồ uống',
        unit: 'chai',
        barcode: '8934683014011',
      }),
    (err) =>
      err instanceof AppError && err.status === 409 && err.code === 'BARCODE_ALREADY_EXISTS'
  );

  // Giữ nguyên barcode của chính sản phẩm đó thì được phép.
  const same = await updateProductV1(db, ADMIN, 'SP-001', {
    name: 'Nước suối Aquafina 500ml',
    category: 'Đồ uống',
    unit: 'chai',
    barcode: '8934683014011',
    minThreshold: 12,
  });
  assert.equal(same.data.barcode, '8934683014011');
});

test('M8: PATCH /api/v1/products/:sku lưu ảnh imageBase64/imageMimeType, chặn MIME không hợp lệ', async () => {
  const db = createMemoryDb();
  const updated = await updateProductV1(db, ADMIN, 'SP-001', {
    name: 'Nước suối Aquafina 500ml',
    category: 'Đồ uống',
    unit: 'chai',
    minThreshold: 12,
    imageBase64: 'iVBORw0KGgo=',
    imageMimeType: 'image/png',
  });
  assert.equal(updated.data.sku, 'SP-001');
  assert.equal(updated.message, 'Đã cập nhật thông tin sản phẩm.');
  assert.equal(db.rows[0].image_base64, 'iVBORw0KGgo=');
  assert.equal(db.rows[0].image_mime_type, 'image/png');

  const router = createRouter();
  registerCatalogV1Routes(router);
  const match = router.match('PATCH', '/api/v1/products/SP-001');
  const req = Readable.from([
    Buffer.from(
      JSON.stringify({
        name: 'Nước suối Aquafina 500ml',
        category: 'Đồ uống',
        unit: 'chai',
        minThreshold: 12,
        imageBase64: 'abc123',
        imageMimeType: 'image/jpeg',
      }),
      'utf8'
    ),
  ]);
  const routed = await match.route.handler({ db, auth: ADMIN, params: match.params, req });
  assert.equal(routed.message, 'Đã cập nhật thông tin sản phẩm.');
  assert.equal(db.rows[0].image_base64, 'abc123');
  assert.equal(db.rows[0].image_mime_type, 'image/jpeg');

  await assert.rejects(
    () =>
      updateProductV1(db, ADMIN, 'SP-001', {
        name: 'Nước suối Aquafina 500ml',
        category: 'Đồ uống',
        unit: 'chai',
        minThreshold: 12,
        imageBase64: 'abc123',
        imageMimeType: 'image/gif',
      }),
    (err) => err instanceof AppError && err.status === 400
  );
});

test('PUT /api/v1/products/:productId: sửa sản phẩm, chặn đổi SKU và SKU không tồn tại', async () => {
  const db = createMemoryDb();
  const updated = await replaceProductV1(db, ADMIN, 'SP-001', {
    sku: 'SP-001',
    name: 'Nước suối Aquafina 500ml (mới)',
    category: 'Đồ uống',
    unit: 'chai',
    price: 9500,
    minThreshold: 12,
  });
  assert.equal(updated.data.productId, 'SP-001');
  assert.equal(updated.data.name, 'Nước suối Aquafina 500ml (mới)');
  assert.equal(updated.data.price, 9500);

  await assert.rejects(
    () =>
      replaceProductV1(db, ADMIN, 'SP-001', {
        sku: 'SP-999',
        name: 'A',
        category: 'B',
        unit: 'C',
      }),
    (err) => err instanceof AppError && err.status === 400 && !!err.fields?.sku
  );
  await assert.rejects(
    () => replaceProductV1(db, ADMIN, 'SP-404', { name: 'A', category: 'B', unit: 'C' }),
    (err) => err instanceof AppError && err.status === 404
  );
});

test('DELETE /api/v1/products/:productId: xoá khi trống dữ liệu, chặn 409 khi còn dữ liệu', async () => {
  const db = createMemoryDb();
  const deleted = await deleteProductV1(db, ADMIN, 'SP-001');
  assert.equal(deleted.data.deleted, true);
  assert.equal(db.rows.length, 0);

  await assert.rejects(
    () => deleteProductV1(db, ADMIN, 'SP-001'),
    (err) => err instanceof AppError && err.status === 404
  );

  const blockedDb = createMemoryDb();
  const baseGet = blockedDb.get.bind(blockedDb);
  blockedDb.get = async (sql, ...params) => {
    if (sql.includes('FROM inventory WHERE sku = ?')) return { total: 2 };
    return baseGet(sql, ...params);
  };
  await assert.rejects(
    () => deleteProductV1(blockedDb, ADMIN, 'SP-001'),
    (err) => err instanceof AppError && err.status === 409 && err.code === 'PRODUCT_HAS_DATA'
  );
  assert.equal(blockedDb.rows.length, 1);
});

test('M6: findByBarcode không trả sản phẩm INACTIVE (BR-CT-02)', async () => {  const db = createMemoryDb();
  const found = await findByBarcode(db, ADMIN, '8934683014011');
  assert.equal(found.data.sku, 'SP-001');

  db.rows[0].status = 'INACTIVE';
  await assert.rejects(
    () => findByBarcode(db, ADMIN, '8934683014011'),
    (err) => err instanceof AppError && err.status === 409 && err.code === 'PRODUCT_INACTIVE'
  );

  const missing = await findByBarcode(db, ADMIN, '0000000000000');
  assert.equal(missing.data, null);
});

test('Bổ sung: GET /api/v1/products/:sku/image và PATCH /api/v1/products/:sku/price — route, quyền và hành vi', async () => {
  const router = createRouter();
  registerCatalogV1Routes(router);
  const registered = router.list();
  assert.ok(registered.includes('GET /api/v1/products/:sku/image'));
  assert.ok(registered.includes('PATCH /api/v1/products/:sku/price'));

  const imageMatch = router.match('GET', '/api/v1/products/SP-001/image');
  assert.equal(imageMatch.route.permission, null);
  assert.equal(imageMatch.params.sku, 'SP-001');
  const priceMatch = router.match('PATCH', '/api/v1/products/SP-001/price');
  assert.equal(priceMatch.route.permission, 'pricing');
  assert.equal(priceMatch.params.sku, 'SP-001');

  const db = createMemoryDb();
  db.rows[0].image_mime_type = 'image/png';
  db.rows[0].image_base64 = 'iVBORw0KGgo=';

  const image = await imageMatch.route.handler({ db, auth: ADMIN, params: imageMatch.params });
  assert.deepEqual(image.data, { mimeType: 'image/png', base64: 'iVBORw0KGgo=' });
  const missingImage = await router
    .match('GET', '/api/v1/products/SP-404/image')
    .route.handler({ db, auth: ADMIN, params: { sku: 'SP-404' } });
  assert.equal(missingImage.data, null);

  const makeReq = (body) => Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]);
  const priceRes = await priceMatch.route.handler({
    db,
    auth: ADMIN,
    params: priceMatch.params,
    req: makeReq({ price: 9500 }),
  });
  assert.equal(priceRes.data.sku, 'SP-001');
  assert.equal(priceRes.data.price, 9500);
  assert.equal(db.rows[0].price, 9500);

  await assert.rejects(
    () =>
      priceMatch.route.handler({
        db,
        auth: {
          role: 'MANAGER',
          staffRole: 'Quản lý',
          staffId: 'st-b1',
          branchId: 'b1',
          branchIds: ['b1'],
        },
        params: priceMatch.params,
        req: makeReq({ price: 9500 }),
      }),
    (err) => err instanceof AppError && err.status === 403
  );
  await assert.rejects(
    () =>
      priceMatch.route.handler({
        db,
        auth: ADMIN,
        params: { sku: 'SP-404' },
        req: makeReq({ price: 9500 }),
      }),
    (err) => err instanceof AppError && err.status === 404
  );
  await assert.rejects(
    () =>
      priceMatch.route.handler({
        db,
        auth: ADMIN,
        params: priceMatch.params,
        req: makeReq({ price: -1 }),
      }),
    (err) => err instanceof AppError && err.status === 400
  );
});
