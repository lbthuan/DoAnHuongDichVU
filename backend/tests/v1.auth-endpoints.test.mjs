import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import { createRouter } from '../src/http/router.mjs';
import { hashPassword } from '../src/utils/password.mjs';
import { registerAuthV1Routes } from '../src/v1/auth.v1.routes.mjs';
import { listStores, registerStoresV1Routes } from '../src/v1/stores.v1.routes.mjs';
import { registerInventoryV1Routes } from '../src/v1/inventory.v1.routes.mjs';
import { registerCatalogV1Routes } from '../src/v1/catalog.v1.routes.mjs';

const setupAuth = () => {
  const router = createRouter();
  registerAuthV1Routes(router);
  return router;
};

const authDb = () => {
  const account = {
    user_id: 'u1',
    staff_id: 'st1',
    name: 'An',
    email: 'an@cuahang.vn',
    phone: '0900000001',
    role: 'STAFF',
    branch_id: 'b1',
    password_hash: hashPassword('123456'),
  };
  const staff = {
    id: 'st1',
    name: 'An',
    email: 'an@cuahang.vn',
    phone: '0900000001',
    role: 'Nhân viên',
    branch_id: 'b1',
    status: 'ACTIVE',
    deleted_at: null,
    code: 'NV001',
  };
  return {
    async get(sql) {
      if (sql.includes('FROM accounts WHERE user_id')) return account;
      if (sql.includes('FROM staff WHERE id')) return staff;
      return null;
    },
    async all(sql) {
      if (sql.includes('FROM staff_permissions')) {
        return [{ staff_id: 'st1', permission: 'orders', enabled: 1 }];
      }
      return [];
    },
    async run() {
      return { changes: 1 };
    },
  };
};

test('v1 auth: các route hồ sơ/mật khẩu đăng ký đúng quyền (public vs cần token)', () => {
  const router = setupAuth();
  const list = router.list();

  for (const expected of [
    'GET /api/v1/auth/profile',
    'PATCH /api/v1/auth/profile',
    'POST /api/v1/auth/change-password/code',
    'POST /api/v1/auth/change-password',
    'POST /api/v1/auth/forgot-password/code',
    'POST /api/v1/auth/forgot-password',
  ]) {
    assert.ok(list.includes(expected), `thiếu route ${expected}`);
  }

  for (const [method, path] of [
    ['GET', '/api/v1/auth/profile'],
    ['PATCH', '/api/v1/auth/profile'],
    ['POST', '/api/v1/auth/change-password/code'],
    ['POST', '/api/v1/auth/change-password'],
  ]) {
    const matched = router.match(method, path);
    assert.equal(matched.route.public, false);
    assert.equal(matched.route.permission, null);
  }

  for (const path of ['/api/v1/auth/forgot-password/code', '/api/v1/auth/forgot-password']) {
    const matched = router.match('POST', path);
    assert.equal(matched.route.public, true);
  }
});

test('v1 auth profile: GET trả hồ sơ tài khoản đang đăng nhập', async () => {
  const router = setupAuth();
  const handler = router.match('GET', '/api/v1/auth/profile').route.handler;

  const result = await handler({ db: authDb(), auth: { id: 'u1' } });

  assert.equal(result.data.id, 'u1');
  assert.equal(result.data.email, 'an@cuahang.vn');
  assert.equal(result.data.phone, '0900000001');
});

test('v1 auth profile: PATCH sai mật khẩu hiện tại → 400 kèm fields.password', async () => {
  const { updateProfile } = await import('../src/services/auth.service.mjs');

  await assert.rejects(
    () => updateProfile(authDb(), { id: 'u1' }, { password: 'sai' }),
    (err) => err.status === 400 && !!err.fields?.password
  );
});

test('v1 auth change-password/forgot-password: thiếu dữ liệu → 400 kèm fields', async () => {
  const { requestForgotPasswordCode, resetForgotPassword, changePassword } = await import(
    '../src/services/auth.service.mjs'
  );

  await assert.rejects(
    () => requestForgotPasswordCode(authDb(), { email: 'khong-phai-email' }),
    (err) => err.status === 400 && !!err.fields?.email
  );
  await assert.rejects(
    () => resetForgotPassword(authDb(), {}),
    (err) =>
      err.status === 400 &&
      !!err.fields?.email &&
      !!err.fields?.verificationCode &&
      !!err.fields?.newPassword
  );
  await assert.rejects(
    () => changePassword(authDb(), { id: 'u1' }, {}),
    (err) =>
      err.status === 400 &&
      !!err.fields?.email &&
      !!err.fields?.verificationCode &&
      !!err.fields?.newPassword
  );
});

test('v1 stores: STAFF chưa phân chi nhánh vẫn xem được ?all=true, không có ?all thì 403', async () => {
  const router = createRouter();
  registerStoresV1Routes(router);
  const branches = [
    { id: 'b1', name: 'Chi nhánh 1', address: 'Địa chỉ 1', is_main_branch: 0 },
    { id: 'b2', name: 'Chi nhánh 2', address: 'Địa chỉ 2', is_main_branch: 1 },
  ];
  const db = {
    async all(sql) {
      assert.match(sql, /FROM branches/);
      return [...branches].sort(
        (a, b) => b.is_main_branch - a.is_main_branch || a.name.localeCompare(b.name)
      );
    },
  };
  const staffWithoutBranch = { role: 'STAFF', staffId: 'st1', branchIds: [] };

  const byHandler = await router
    .match('GET', '/api/v1/stores')
    .route.handler({ db, auth: staffWithoutBranch, query: { all: 'true' } });
  assert.deepEqual(
    byHandler.data.map((store) => store.id),
    ['b2', 'b1']
  );
  assert.equal(byHandler.data[0].name, 'Chi nhánh 2');
  assert.equal(byHandler.data[0].address, 'Địa chỉ 2');
  assert.equal(byHandler.meta.total, 2);

  const direct = await listStores(db, staffWithoutBranch, { all: true });
  assert.equal(direct.data.length, 2);

  await assert.rejects(
    () => listStores(db, staffWithoutBranch, {}),
    (err) => err.status === 403
  );
});

test('v1 auth login/me: bổ sung staffRole, branchIds, permissions và giữ nguyên field cũ', async () => {
  const router = setupAuth();
  const db = authDb();

  const loginHandler = router.match('POST', '/api/v1/auth/login').route.handler;
  const req = Readable.from([
    Buffer.from(JSON.stringify({ email: 'an@cuahang.vn', password: '123456' }), 'utf8'),
  ]);
  req.headers = { 'x-client-platform': 'mobile' };
  const login = await loginHandler({ db, req });

  assert.equal(login.data.user.userId, 'u1');
  assert.equal(login.data.user.fullName, 'An');
  assert.equal(login.data.user.role, 'CASHIER');
  assert.equal(login.data.user.storeId, 'b1');
  assert.equal(login.data.user.staffRole, 'Nhân viên');
  assert.deepEqual(login.data.user.branchIds, ['b1']);
  assert.equal(login.data.user.permissions.orders, true);
  assert.equal(login.data.user.permissions.pricing, false);

  const meHandler = router.match('GET', '/api/v1/auth/me').route.handler;
  const me = await meHandler({
    db,
    auth: {
      id: 'u1',
      name: 'An',
      email: 'an@cuahang.vn',
      role: 'STAFF',
      staffId: 'st1',
      staffRole: 'Nhân viên',
      branchId: 'b1',
      branchIds: ['b1'],
    },
  });

  assert.equal(me.data.userId, 'u1');
  assert.equal(me.data.fullName, 'An');
  assert.equal(me.data.role, 'CASHIER');
  assert.equal(me.data.storeId, 'b1');
  assert.equal(me.data.staffRole, 'Nhân viên');
  assert.deepEqual(me.data.branchIds, ['b1']);
  assert.equal(me.data.permissions.orders, true);
  assert.equal(me.data.permissions.pricing, false);
});

test('v1 inventory: ẩn sellingPrice khi thiếu quyền pricing, giữ cho Admin/quyền pricing', async () => {
  const router = createRouter();
  registerInventoryV1Routes(router);
  const handler = router.match('GET', '/api/v1/inventories').route.handler;
  const row = {
    id: 'i1',
    branch_id: 'b1',
    sku: 'SP1',
    quantity: 5,
    updated_at: new Date(),
    name: 'Nước suối',
    category: 'Đồ uống',
    unit: 'chai',
    price: 10000,
    barcode: '8930001',
    min_threshold: 10,
    capacity_weight: null,
    appearance_description: null,
    last_import_price: 7000,
    product_status: 'ACTIVE',
  };
  const makeDb = (pricingEnabled) => ({
    async get(sql) {
      if (sql.includes('COUNT(*)')) return { total: 1 };
      if (sql.includes('FROM staff_permissions')) return pricingEnabled ? { enabled: 1 } : null;
      return null;
    },
    async all() {
      return [row];
    },
  });

  const staffAuth = {
    role: 'STAFF',
    staffId: 'st1',
    staffRole: 'Nhân viên',
    branchId: 'b1',
    branchIds: ['b1'],
  };
  const staffRes = await handler({ db: makeDb(false), req: { headers: {} }, auth: staffAuth, query: { storeId: 'b1' } });
  assert.equal('sellingPrice' in staffRes.data[0], false);
  assert.equal(staffRes.data[0].inventoryId, 'i1');
  assert.equal(staffRes.data[0].quantity, 5);
  assert.equal(staffRes.data[0].lastImportPrice, 7000);
  assert.equal(staffRes.data[0].isLowStock, true);

  const managerAuth = { ...staffAuth, role: 'MANAGER', staffRole: 'Quản lý' };
  const managerRes = await handler({
    db: makeDb(true),
    req: { headers: {} },
    auth: managerAuth,
    query: { storeId: 'b1' },
  });
  assert.equal(managerRes.data[0].sellingPrice, 10000);

  const adminRes = await handler({
    db: makeDb(false),
    req: { headers: {} },
    auth: { role: 'ADMIN', staffId: null },
    query: { storeId: 'b1' },
  });
  assert.equal(adminRes.data[0].sellingPrice, 10000);
});

test('v1 inventory: PATCH /api/v1/inventories/imports/:id đăng ký với quyền import', () => {
  const router = createRouter();
  registerInventoryV1Routes(router);
  assert.ok(router.list().includes('PATCH /api/v1/inventories/imports/:id'));
  const matched = router.match('PATCH', '/api/v1/inventories/imports/imp1');
  assert.ok(matched.route);
  assert.equal(matched.route.permission, 'import');
  assert.equal(matched.params.id, 'imp1');
});

test('v1 products barcode: mặc định 409 PRODUCT_INACTIVE; ?includeInactive=true trả sản phẩm ngừng bán', async () => {
  const router = createRouter();
  registerCatalogV1Routes(router);
  const handler = router.match('GET', '/api/v1/products/barcode/8930001').route.handler;
  const db = {
    async get() {
      return {
        sku: 'SP-001',
        name: 'Nước suối',
        category: 'Đồ uống',
        unit: 'chai',
        price: 10000,
        cost_price: 7000,
        barcode: '8930001',
        min_threshold: 10,
        image_file: null,
        status: 'INACTIVE',
      };
    },
  };

  await assert.rejects(
    () => handler({ db, params: { barcode: '8930001' }, query: {} }),
    (err) => err.status === 409 && err.code === 'PRODUCT_INACTIVE'
  );

  const lookup = await handler({
    db,
    params: { barcode: '8930001' },
    query: { includeInactive: 'true' },
  });
  assert.equal(lookup.data.sku, 'SP-001');
  assert.equal(lookup.data.status, 'INACTIVE');
});
