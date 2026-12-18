import assert from 'node:assert/strict';
import test from 'node:test';
import { createRouter } from '../src/http/router.mjs';
import { create } from '../src/services/transfers.service.mjs';
import { registerInventoryV1Routes } from '../src/v1/inventory.v1.routes.mjs';

const manager = (branchId) => ({
  role: 'MANAGER',
  staffRole: 'Quản lý',
  staffId: `st-${branchId}`,
  branchId,
  branchIds: [branchId],
  name: `Quản lý ${branchId}`,
});
const MANAGER_B2 = manager('B2');

const createDb = ({ codeExists = false } = {}) => ({
  async get(sql, ...params) {
    if (sql.includes('FROM stock_transfers WHERE lower(code)')) {
      return codeExists ? { id: 't9' } : null;
    }
    if (sql.startsWith('SELECT * FROM branches WHERE id = ?')) {
      return params[0] === 'B1' ? { id: 'B1', name: 'Chi nhánh nhận' } : null;
    }
    return null;
  },
  async all() {
    return [];
  },
  async run() {
    return { changes: 0 };
  },
});

test('GĐ2: route POST /api/v1/inventories/transfers có quyền inventory', () => {
  const router = createRouter();
  registerInventoryV1Routes(router);

  assert.ok(router.list().includes('POST /api/v1/inventories/transfers'));
  const matched = router.match('POST', '/api/v1/inventories/transfers');
  assert.equal(matched.route.permission, 'inventory');
  assert.equal(matched.params?.id, undefined);
});

test('GĐ2: tạo phiếu chuyển kho v1 dùng chung kiểm tra đầu vào của service (400/409)', async () => {
  await assert.rejects(
    () => create(createDb(), MANAGER_B2, {}),
    (err) => err.status === 400 && Boolean(err.fields?.code)
  );
  await assert.rejects(
    () => create(createDb(), MANAGER_B2, { code: 'TR-1', type: 'IMPORT' }),
    (err) => err.status === 400
  );
  await assert.rejects(
    () => create(createDb(), MANAGER_B2, { code: 'TR-1' }),
    (err) => err.status === 400
  );
  await assert.rejects(
    () => create(createDb({ codeExists: true }), MANAGER_B2, { code: 'TR-1' }),
    (err) => err.status === 409 && err.code === 'CODE_ALREADY_EXISTS'
  );
});
