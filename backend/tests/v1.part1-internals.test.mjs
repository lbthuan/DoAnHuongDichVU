import assert from 'node:assert/strict';
import test from 'node:test';
import { createRouter } from '../src/http/router.mjs';
import { listInternalStores, registerStoresV1Routes } from '../src/v1/stores.v1.routes.mjs';
import { countOnDutyV1, listStoreOnDutyV1, registerStaffV1Routes } from '../src/v1/staff.v1.routes.mjs';
import { registerInventoryV1Routes } from '../src/v1/inventory.v1.routes.mjs';

const ADMIN = { role: 'ADMIN', staffId: null };
const MANAGER_B1 = { role: 'MANAGER', staffRole: 'Quản lý', staffId: 's1', branchId: 'b1', branchIds: ['b1'] };

const createDb = () => {
  const branches = [
    { id: 'b1', name: 'Chi nhánh Quận 1', address: 'A', phone: null, lat: null, lng: null, is_main_branch: 1 },
    { id: 'b2', name: 'Chi nhánh Quận 3', address: 'B', phone: null, lat: null, lng: null, is_main_branch: 0 },
  ];
  const sessions = [
    { user_id: 'u1', store_id: 'b1', role: 'CASHIER', logout_at: null, last_active_at: new Date() },
    { user_id: 'u2', store_id: 'b1', role: 'CASHIER', logout_at: new Date(), last_active_at: new Date() }, // logged out
    { user_id: 'u3', store_id: 'b2', role: 'CASHIER', logout_at: null, last_active_at: new Date() },
  ];
  const inventory = [
    { branch_id: 'b1', quantity: 2, min_threshold: 5 },
    { branch_id: 'b1', quantity: 10, min_threshold: 5 },
    { branch_id: 'b2', quantity: 1, min_threshold: 3 },
  ];

  return {
    async all(sql) {
      if (sql.includes('FROM branches ORDER BY')) return [...branches];
      return [];
    },
    async get(sql, ...params) {
      if (sql.startsWith('SELECT * FROM branches WHERE id = ?') || sql.startsWith('SELECT id, name FROM branches WHERE id = ?')) {
        return branches.find((b) => b.id === params[0]) ?? null;
      }
      if (sql.includes('FROM user_sessions')) {
        const filtered = sessions.filter((s) => {
          if (s.role !== 'CASHIER') return false;
          if (s.logout_at !== null) return false;
          // active in 30 min: we treat all non-logout as active for this mock
          if (sql.includes('store_id = ?')) return s.store_id === params[0];
          return true;
        });
        const distinct = new Set(filtered.map((s) => s.user_id));
        return { total: distinct.size };
      }
      if (sql.includes('FROM inventory i') && sql.includes('JOIN products p')) {
        const storeId = sql.includes('i.branch_id = ?') ? params[0] : null;
        const count = inventory.filter((r) => r.quantity <= r.min_threshold && (!storeId || r.branch_id === storeId)).length;
        return { total: count };
      }
      if (sql.includes('COUNT(*) AS total FROM branches')) {
        return { total: branches.length };
      }
      return null;
    },
  };
};

test('P1: GET /internal/stores trả danh sách cơ bản', async () => {
  const res = await listInternalStores(createDb());
  assert.deepEqual(res.data.map((s) => s.storeId), ['b1', 'b2']);
  assert.equal(res.data[0].isMainBranch, true);
});

test('P1: GET /internal/staff/on-duty/count đếm theo storeId và tổng', async () => {
  const db = createDb();
  const b1 = await countOnDutyV1(db, 'b1');
  assert.deepEqual(b1.data, { count: 1 });
  const all = await countOnDutyV1(db, '');
  assert.deepEqual(all.data, { count: 2 }); // u1 (b1) + u3 (b2)
});

test('P1: route /internal/stores và /internal/staff/on-duty/count đăng ký internal', () => {
  const router = createRouter();
  registerStoresV1Routes(router);
  registerStaffV1Routes(router);
  const internalStores = router.match('GET', '/internal/stores');
  assert.equal(internalStores.route.internal, true);
  const onDutyCount = router.match('GET', '/internal/staff/on-duty/count');
  assert.equal(onDutyCount.route.internal, true);
});

test('P1: GET /api/v1/stores/:storeId/staff/on-duty chặn manager khác chi nhánh', async () => {
  const db = {
    async get(sql, ...params) {
      if (sql.startsWith('SELECT * FROM branches WHERE id = ?') || sql.startsWith('SELECT id, name FROM branches WHERE id = ?')) {
        if (params[0] === 'b1') return { id: 'b1', name: 'Chi nhánh Quận 1' };
        if (params[0] === 'b2') return { id: 'b2', name: 'Chi nhánh Quận 3' };
        return null;
      }
      if (sql.includes('FROM user_sessions')) return { total: 0 };
      return null;
    },
    async all() { return []; },
  };
  await assert.rejects(
    () => listStoreOnDutyV1(db, MANAGER_B1, 'b2'),
    (err) => err.status === 403
  );
});

test('P1: route /internal/inventories/alerts/count đăng ký internal', () => {
  const router = createRouter();
  registerInventoryV1Routes(router);
  const alerts = router.match('GET', '/internal/inventories/alerts/count');
  assert.equal(alerts.route.internal, true);
});
