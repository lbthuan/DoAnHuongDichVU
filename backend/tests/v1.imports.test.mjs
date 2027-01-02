import assert from 'node:assert/strict';
import test from 'node:test';
import { createRouter } from '../src/http/router.mjs';
import {
  confirmImportV1,
  getImportV1,
  listImportsV1,
  registerInventoryV1Routes,
} from '../src/v1/inventory.v1.routes.mjs';

const manager = (branchId) => ({
  role: 'MANAGER',
  staffRole: 'Quản lý',
  staffId: `st-${branchId}`,
  branchId,
  branchIds: [branchId],
  name: `Quản lý ${branchId}`,
});
const MANAGER_B1 = manager('B1');
const MANAGER_B2 = manager('B2');
const ADMIN = { role: 'ADMIN', staffId: null };

const createDb = ({ status = 'RECEIVED' } = {}) => {
  const branches = [
    { id: 'B1', name: 'Chi nhánh nhận' },
    { id: 'B2', name: 'Chi nhánh gửi' },
  ];
  const transfers = [
    {
      id: 'imp1',
      code: 'PN-001',
      type: 'IMPORT',
      status,
      from_branch_id: null,
      to_branch_id: 'B1',
      created_by_name: 'Nhân viên B1',
      handled_by_name: 'Nhân viên B1',
      created_at: new Date('2026-12-18T01:00:00Z'),
    },
    {
      id: 'tr1',
      code: 'TR-001',
      type: 'TRANSFER',
      status: 'PENDING',
      from_branch_id: 'B2',
      to_branch_id: 'B1',
      created_by_name: 'Nhân viên B2',
      handled_by_name: null,
      created_at: new Date('2026-12-18T02:00:00Z'),
    },
  ];
  const items = [
    {
      id: 'i1',
      transfer_id: 'imp1',
      item_id: 'inv-b1-sp1',
      item_name: 'Nước suối',
      quantity: 5,
      unit: 'chai',
      import_price: 4000,
      expiry_date: null,
    },
  ];

  const withBranchNames = (row) => ({
    ...row,
    from_branch_name: branches.find((b) => b.id === row.from_branch_id)?.name ?? null,
    to_branch_name: branches.find((b) => b.id === row.to_branch_id)?.name ?? null,
  });

  return {
    async get(sql, ...params) {
      if (sql.includes('FROM stock_transfers t') && sql.includes('WHERE t.id = ?')) {
        const row = transfers.find((t) => t.id === params[0]);
        return row ? withBranchNames(row) : null;
      }
      return null;
    },
    async all(sql, ...params) {
      if (sql.includes('FROM stock_transfer_items WHERE transfer_id = ?')) {
        return items.filter((item) => item.transfer_id === params[0]);
      }
      if (sql.includes('FROM stock_transfer_shortage_lines')) return [];
      if (sql.includes('FROM stock_transfer_items WHERE transfer_id IN')) {
        return items.filter((item) => params.includes(item.transfer_id));
      }
      if (sql.includes('FROM stock_transfers t')) {
        let index = 0;
        let branchId = null;
        let type = null;
        let statusFilter = null;
        if (sql.includes('(t.to_branch_id = ? OR t.from_branch_id = ?)')) {
          branchId = params[index];
          index += 2;
        }
        if (sql.includes('t.type = ?')) {
          type = params[index];
          index += 1;
        }
        if (sql.includes('t.status = ?')) {
          statusFilter = params[index];
          index += 1;
        }
        return transfers
          .filter(
            (t) =>
              !branchId || t.to_branch_id === branchId || t.from_branch_id === branchId
          )
          .filter((t) => !type || t.type === type)
          .filter((t) => !statusFilter || t.status === statusFilter)
          .map(withBranchNames);
      }
      return [];
    },
  };
};

test('GĐ2: route imports v1 đăng ký đúng với quyền import', () => {
  const router = createRouter();
  registerInventoryV1Routes(router);
  const list = router.list();

  assert.ok(list.includes('GET /api/v1/inventories/imports'));
  assert.ok(list.includes('GET /api/v1/inventories/imports/:id'));
  assert.ok(list.includes('POST /api/v1/inventories/imports'));
  assert.ok(list.includes('POST /api/v1/inventories/imports/:id/confirm'));

  for (const [method, path] of [
    ['GET', '/api/v1/inventories/imports'],
    ['GET', '/api/v1/inventories/imports/imp1'],
    ['POST', '/api/v1/inventories/imports'],
    ['POST', '/api/v1/inventories/imports/imp1/confirm'],
  ]) {
    const matched = router.match(method, path);
    assert.equal(matched.route.permission, 'import');
  }
});

test('GĐ2: danh sách phiếu nhập chỉ trả phiếu IMPORT, Manager chỉ thấy chi nhánh mình', async () => {
  const db = createDb();

  const admin = await listImportsV1(db, ADMIN, {});
  assert.deepEqual(admin.data.map((note) => note.id), ['imp1']);
  assert.equal(admin.data[0].type, 'IMPORT');

  const manager = await listImportsV1(db, MANAGER_B1, {});
  assert.deepEqual(manager.data.map((note) => note.id), ['imp1']);

  await assert.rejects(
    () => listImportsV1(db, MANAGER_B1, { storeId: 'B2' }),
    (err) => err.status === 403
  );
});

test('GĐ2: chi tiết phiếu nhập — xem được theo chi nhánh, phiếu chuyển kho và thiếu mã trả 404', async () => {
  const db = createDb();

  const detail = await getImportV1(db, MANAGER_B1, 'imp1');
  assert.equal(detail.data.id, 'imp1');
  assert.equal(detail.data.items[0].importPrice, 4000);

  const byAdmin = await getImportV1(db, ADMIN, 'imp1');
  assert.equal(byAdmin.data.id, 'imp1');

  await assert.rejects(
    () => getImportV1(db, MANAGER_B2, 'imp1'),
    (err) => err.status === 403
  );
  await assert.rejects(
    () => getImportV1(db, MANAGER_B1, 'tr1'),
    (err) => err.status === 404
  );
  await assert.rejects(
    () => getImportV1(db, MANAGER_B1, 'khong-co'),
    (err) => err.status === 404
  );
});

test('GĐ2: xác nhận phiếu nhập — phiếu RECEIVED trả lại phiếu (không cộng tồn), phiếu khác 409', async () => {
  const received = await confirmImportV1(createDb(), MANAGER_B1, 'imp1');
  assert.equal(received.data.id, 'imp1');
  assert.equal(received.data.status, 'RECEIVED');
  assert.equal(received.message, 'Phiếu nhập đã được xác nhận.');

  await assert.rejects(
    () => confirmImportV1(createDb(), MANAGER_B2, 'imp1'),
    (err) => err.status === 403
  );
  await assert.rejects(
    () => confirmImportV1(createDb({ status: 'PENDING' }), MANAGER_B1, 'imp1'),
    (err) => err.status === 409 && err.code === 'IMPORT_NOT_RECEIVED'
  );
});
