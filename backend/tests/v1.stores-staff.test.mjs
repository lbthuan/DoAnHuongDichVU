import assert from 'node:assert/strict';
import test from 'node:test';
import { createRouter } from '../src/http/router.mjs';
import { getStoreById, registerStoresV1Routes } from '../src/v1/stores.v1.routes.mjs';
import {
  listOnDutyV1,
  listStoreStaffV1,
  registerStaffV1Routes,
} from '../src/v1/staff.v1.routes.mjs';

const ADMIN = { role: 'ADMIN', staffId: null };
const MANAGER_B1 = {
  role: 'MANAGER',
  staffRole: 'Quản lý',
  staffId: 'st-b1',
  branchId: 'b1',
  branchIds: ['b1'],
};
const MANAGER_B2 = {
  role: 'MANAGER',
  staffRole: 'Quản lý',
  staffId: 'st-b2',
  branchId: 'b2',
  branchIds: ['b2'],
};

const BRANCHES = [
  { id: 'b1', name: 'Chi nhánh Quận 1', address: '123 Nguyễn Huệ', is_main_branch: 1 },
  { id: 'b2', name: 'Chi nhánh Quận 3', address: '45 Võ Văn Tần', is_main_branch: 0 },
];

const STAFF_ROWS = [
  {
    id: 's1',
    branch_id: 'b1',
    code: 'NV001',
    name: 'An',
    email: 'an@cuahang.vn',
    role: 'Nhân viên',
    status: 'ACTIVE',
    is_cashier: 0,
    last_active_at: new Date(),
  },
  {
    id: 's3',
    branch_id: 'b1',
    code: 'NV002',
    name: 'Cường',
    email: 'cuong@cuahang.vn',
    role: 'Nhân viên',
    status: 'ACTIVE',
    is_cashier: 0,
    last_active_at: null,
  },
  {
    id: 's2',
    branch_id: 'b2',
    code: 'NV001',
    name: 'Bình',
    email: 'binh@cuahang.vn',
    role: 'Nhân viên',
    status: 'ACTIVE',
    is_cashier: 0,
    last_active_at: new Date(),
  },
];

const ASSIGNMENTS = new Map([
  ['s1', ['b1']],
  ['s2', ['b2']],
  ['s3', ['b1']],
]);

const createDb = () => ({
  async get(sql, ...params) {
    if (sql.includes('FROM branches WHERE id = ?')) {
      const row = BRANCHES.find((branch) => branch.id === params[0]);
      return row ? { id: row.id, name: row.name } : null;
    }
    return null;
  },
  async all(sql, ...params) {
    if (sql.includes('FROM staff_permissions')) return [];
    if (sql.includes('FROM staff_branch_assignments WHERE staff_id = ?')) {
      return (ASSIGNMENTS.get(params[0]) ?? []).map((branchId) => ({ branch_id: branchId }));
    }
    if (sql.includes('FROM staff s')) {
      const branchId = params[0];
      return STAFF_ROWS.filter((row) =>
        (ASSIGNMENTS.get(row.id) ?? []).includes(branchId)
      ).sort((a, b) => a.code.localeCompare(b.code));
    }
    if (sql.includes('FROM staff WHERE deleted_at IS NULL')) {
      return [...STAFF_ROWS].sort((a, b) => a.code.localeCompare(b.code));
    }
    return [];
  },
});

test('GĐ2: GET /api/v1/stores/:storeId — Admin xem mọi chi nhánh, Manager chỉ chi nhánh mình, thiếu 404', async () => {
  const db = createDb();

  const byAdmin = await getStoreById(db, ADMIN, 'b2');
  assert.equal(byAdmin.data.id, 'b2');
  assert.equal(byAdmin.data.name, 'Chi nhánh Quận 3');

  const byManager = await getStoreById(db, MANAGER_B1, 'b1');
  assert.equal(byManager.data.id, 'b1');

  await assert.rejects(
    () => getStoreById(db, MANAGER_B1, 'b2'),
    (err) => err.status === 403
  );
  await assert.rejects(
    () => getStoreById(db, ADMIN, 'b404'),
    (err) => err.status === 404
  );
});

test('GĐ2: GET /api/v1/stores/:storeId/staff lọc theo chi nhánh, chặn chi nhánh khác và thiếu chi nhánh', async () => {
  const db = createDb();

  const admin = await listStoreStaffV1(db, ADMIN, 'b2');
  assert.deepEqual(admin.data.map((member) => member.id), ['s2']);
  assert.equal(admin.meta.total, 1);

  const manager = await listStoreStaffV1(db, MANAGER_B1, 'b1');
  assert.deepEqual(manager.data.map((member) => member.id).sort(), ['s1', 's3']);

  await assert.rejects(
    () => listStoreStaffV1(db, MANAGER_B1, 'b2'),
    (err) => err.status === 403
  );
  await assert.rejects(
    () => listStoreStaffV1(db, MANAGER_B1, 'b404'),
    (err) => err.status === 404
  );
});

test('GĐ2: GET /api/v1/staff/on-duty chỉ trả nhân viên đang hoạt động, lọc theo chi nhánh', async () => {
  const db = createDb();

  const admin = await listOnDutyV1(db, ADMIN, {});
  assert.deepEqual(admin.data.map((member) => member.id).sort(), ['s1', 's2']);
  assert.ok(admin.data.every((member) => member.isActive === true));

  const manager = await listOnDutyV1(db, MANAGER_B1, {});
  assert.deepEqual(manager.data.map((member) => member.id), ['s1']);

  const byAdminStore = await listOnDutyV1(db, ADMIN, { storeId: 'b2' });
  assert.deepEqual(byAdminStore.data.map((member) => member.id), ['s2']);

  await assert.rejects(
    () => listOnDutyV1(db, MANAGER_B1, { storeId: 'b2' }),
    (err) => err.status === 403
  );
  await assert.rejects(
    () => listOnDutyV1(db, MANAGER_B2, { branchId: 'b1' }),
    (err) => err.status === 403
  );
});

test('GĐ2: route chi nhánh / nhân viên v1 đăng ký đúng và không cần quyền riêng', () => {
  const router = createRouter();
  registerStoresV1Routes(router);
  registerStaffV1Routes(router);
  const list = router.list();

  assert.ok(list.includes('GET /api/v1/stores/:storeId'));
  assert.ok(list.includes('GET /api/v1/stores/:storeId/staff'));
  assert.ok(list.includes('GET /api/v1/staff/on-duty'));

  const store = router.match('GET', '/api/v1/stores/b1');
  assert.equal(store.route.permission, null);
  assert.equal(store.params.storeId, 'b1');

  const staff = router.match('GET', '/api/v1/stores/b1/staff');
  assert.equal(staff.route.permission, null);
  assert.equal(staff.params.storeId, 'b1');

  const onDuty = router.match('GET', '/api/v1/staff/on-duty');
  assert.equal(onDuty.route.permission, null);
});
