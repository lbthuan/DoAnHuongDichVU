import assert from 'node:assert/strict';
import test from 'node:test';
import { createRouter } from '../src/http/router.mjs';
import { cancel, close, create, updateCount } from '../src/services/audits.service.mjs';
import { registerInventoryV1Routes } from '../src/v1/inventory.v1.routes.mjs';

const admin = {
  id: 'u-admin',
  role: 'ADMIN',
  staffId: null,
  name: 'Admin',
  branchId: null,
  branchIds: [],
};
const manager = (branchId) => ({
  id: `u-${branchId}`,
  role: 'MANAGER',
  staffRole: 'Quản lý',
  staffId: `st-${branchId}`,
  branchId,
  branchIds: [branchId],
  name: `Quản lý ${branchId}`,
});
const MANAGER_B1 = manager('B1');
const MANAGER_B2 = manager('B2');

const runTx = async (work) => work(currentDb);
let currentDb = null;

const createTxDb = () => {
  const branches = [
    { id: 'B1', name: 'Chi nhánh 1', address: 'A', is_main_branch: 1 },
    { id: 'B2', name: 'Chi nhánh 2', address: 'B', is_main_branch: 0 },
  ];
  const products = [
    { sku: 'SP1', name: 'Nước suối', unit: 'chai' },
    { sku: 'SP2', name: 'Mì gói', unit: 'gói' },
  ];
  const inventory = [
    { id: 'inv-b1-sp1', branch_id: 'B1', sku: 'SP1', quantity: 10, updated_at: new Date() },
    { id: 'inv-b1-sp2', branch_id: 'B1', sku: 'SP2', quantity: 4, updated_at: new Date() },
  ];
  const audits = [];
  const auditItems = [];

  const db = {
    state: { branches, products, inventory, audits, auditItems },
    async get(sql, ...params) {
      if (sql.includes('FROM branches WHERE id = ?')) {
        return branches.find((b) => b.id === params[0]) ?? null;
      }
      if (sql.includes('FROM stock_audits a') && sql.includes('WHERE a.id = ?')) {
        const row = audits.find((a) => a.id === params[0]);
        if (!row) return null;
        return {
          ...row,
          branch_name: branches.find((b) => b.id === row.branch_id)?.name ?? null,
        };
      }
      return null;
    },
    async all(sql, ...params) {
      if (sql.includes('FROM stock_audit_items') && sql.includes('WHERE audit_id = ?')) {
        return auditItems
          .filter((item) => item.audit_id === params[0])
          .sort((a, b) => a.sku.localeCompare(b.sku));
      }
      if (sql.includes('FROM inventory i') && sql.includes('JOIN products p')) {
        return inventory
          .filter((row) => row.branch_id === params[0])
          .sort((a, b) => a.sku.localeCompare(b.sku))
          .map((row) => {
            const product = products.find((p) => p.sku === row.sku);
            return { sku: row.sku, quantity: row.quantity, name: product.name, unit: product.unit };
          });
      }
      if (sql.includes('FROM stock_audits a')) {
        return audits
          .filter((a) => !params[0] || a.branch_id === params[0])
          .map((a) => {
            const items = auditItems.filter((i) => i.audit_id === a.id);
            return {
              ...a,
              branch_name: branches.find((b) => b.id === a.branch_id)?.name ?? null,
              item_count: items.length,
              counted_item_count: items.filter((i) => i.counted_quantity !== null).length,
            };
          });
      }
      return [];
    },
    async run(sql, ...params) {
      if (sql.startsWith('INSERT INTO stock_audits')) {
        const [id, branchId, status, note, userId, userName, createdAt] = params;
        audits.push({
          id,
          branch_id: branchId,
          status,
          note,
          created_by_user_id: userId,
          created_by_name: userName,
          created_at: createdAt,
          closed_by_name: null,
          closed_at: null,
        });
        return { changes: 1 };
      }
      if (sql.startsWith('INSERT INTO stock_audit_items')) {
        const [auditId, sku, productName, unit, systemQuantity, counted, difference] = params;
        auditItems.push({
          audit_id: auditId,
          sku,
          product_name: productName,
          unit,
          system_quantity: systemQuantity,
          counted_quantity: counted,
          difference,
        });
        return { changes: 1 };
      }
      if (sql.includes('UPDATE stock_audit_items')) {
        const [counted, difference, auditId, sku] = params;
        const item = auditItems.find((i) => i.audit_id === auditId && i.sku === sku);
        if (!item) return { changes: 0 };
        item.counted_quantity = counted;
        item.difference = difference;
        return { changes: 1 };
      }
      if (sql.startsWith('UPDATE stock_audits SET status = ? WHERE id = ?')) {
        const [status, id] = params;
        const row = audits.find((a) => a.id === id);
        if (!row) return { changes: 0 };
        row.status = status;
        return { changes: 1 };
      }
      if (sql.includes("SET status = 'CANCELLED'")) {
        const row = audits.find((a) => a.id === params[0]);
        if (!row) return { changes: 0 };
        row.status = 'CANCELLED';
        return { changes: 1 };
      }
      if (sql.includes("SET status = 'CLOSED'")) {
        const [closedBy, closedAt, id] = params;
        const row = audits.find((a) => a.id === id);
        if (!row) return { changes: 0 };
        row.status = 'CLOSED';
        row.closed_by_name = closedBy;
        row.closed_at = closedAt;
        return { changes: 1 };
      }
      if (sql.includes('UPDATE inventory') && sql.includes('SET quantity = ?')) {
        const [qty, , branchId, sku] = params;
        const row = inventory.find((r) => r.branch_id === branchId && r.sku === sku);
        if (!row) return { changes: 0 };
        row.quantity = qty;
        return { changes: 1 };
      }
      if (sql.startsWith('INSERT INTO inventory')) {
        const [id, branchId, sku, qty, updatedAt] = params;
        inventory.push({ id, branch_id: branchId, sku, quantity: qty, updated_at: updatedAt });
        return { changes: 1 };
      }
      return { changes: 0 };
    },
  };
  return db;
};

const stockOf = (db, branchId, sku) =>
  db.state.inventory.find((r) => r.branch_id === branchId && r.sku === sku)?.quantity;

test('M9: tạo phiếu chụp tồn hệ thống; Manager chi nhánh khác bị chặn 403', async () => {
  currentDb = createTxDb();

  const result = await create(currentDb, MANAGER_B1, { note: 'Kiểm kê cuối ngày' }, { runTx });
  assert.equal(result.data.branchId, 'B1');
  assert.equal(result.data.status, 'DRAFT');
  assert.equal(result.data.items.length, 2);
  assert.equal(result.data.items[0].sku, 'SP1');
  assert.equal(result.data.items[0].systemQuantity, 10);
  assert.equal(result.data.items[0].countedQuantity, null);
  assert.equal(result.data.items[1].systemQuantity, 4);

  await assert.rejects(
    create(currentDb, MANAGER_B2, { storeId: 'B1' }, { runTx }),
    (err) => err.status === 403
  );
  await assert.rejects(
    create(currentDb, ADMIN_USER(), {}, { runTx }),
    (err) => err.status === 400
  );
});

const ADMIN_USER = () => admin;

test('M9: tạo phiếu chọn mặt hàng; nhập số âm 400; nhập đủ chuyển COUNTED', async () => {
  currentDb = createTxDb();
  const created = await create(
    currentDb,
    admin,
    { storeId: 'B1', items: ['SP2'] },
    { runTx }
  );
  const id = created.data.id;
  assert.equal(created.data.items.length, 1);
  assert.equal(created.data.items[0].sku, 'SP2');

  await assert.rejects(
    updateCount(
      currentDb,
      MANAGER_B1,
      id,
      { items: [{ sku: 'SP2', countedQuantity: -1 }] },
      { runTx }
    ),
    (err) => err.status === 400
  );
  await assert.rejects(
    updateCount(
      currentDb,
      MANAGER_B2,
      id,
      { items: [{ sku: 'SP2', countedQuantity: 3 }] },
      { runTx }
    ),
    (err) => err.status === 403
  );

  const partial = await updateCount(
    currentDb,
    MANAGER_B1,
    id,
    { items: [{ sku: 'SP2', countedQuantity: 3 }] },
    { runTx }
  );
  assert.equal(partial.data.status, 'COUNTED');
  assert.equal(partial.data.items[0].difference, -1);
});

test('M10: chốt khi chưa đếm đủ bị 409; chốt xong điều chỉnh tồn kho đúng chênh lệch', async () => {
  currentDb = createTxDb();
  const created = await create(currentDb, MANAGER_B1, {}, { runTx });
  const id = created.data.id;

  await assert.rejects(
    close(currentDb, MANAGER_B1, id, { runTx }),
    (err) => err.status === 409 && err.code === 'AUDIT_NOT_COUNTED'
  );

  await updateCount(
    currentDb,
    MANAGER_B1,
    id,
    {
      items: [
        { sku: 'SP1', countedQuantity: 12 },
        { sku: 'SP2', countedQuantity: 4 },
      ],
    },
    { runTx }
  );

  const closed = await close(currentDb, MANAGER_B1, id, { runTx });
  assert.equal(closed.data.status, 'CLOSED');
  assert.equal(closed.data.closedByName, 'Quản lý B1');
  assert.equal(closed.data.adjustments.length, 1);
  assert.equal(closed.data.adjustments[0].sku, 'SP1');
  assert.equal(closed.data.adjustments[0].difference, 2);
  assert.equal(stockOf(currentDb, 'B1', 'SP1'), 12);
  assert.equal(stockOf(currentDb, 'B1', 'SP2'), 4);

  // Sửa / chốt / huỷ phiếu đã chốt → 409.
  await assert.rejects(
    updateCount(
      currentDb,
      MANAGER_B1,
      id,
      { items: [{ sku: 'SP1', countedQuantity: 1 }] },
      { runTx }
    ),
    (err) => err.status === 409 && err.code === 'AUDIT_ALREADY_LOCKED'
  );
  await assert.rejects(
    close(currentDb, MANAGER_B1, id, { runTx }),
    (err) => err.status === 409 && err.code === 'AUDIT_ALREADY_LOCKED'
  );
  await assert.rejects(
    cancel(currentDb, MANAGER_B1, id, { runTx }),
    (err) => err.status === 409 && err.code === 'AUDIT_ALREADY_LOCKED'
  );
});

test('M9: huỷ phiếu chưa chốt; Manager chi nhánh khác không huỷ được', async () => {
  currentDb = createTxDb();
  const created = await create(currentDb, MANAGER_B1, {}, { runTx });
  const id = created.data.id;

  await assert.rejects(
    cancel(currentDb, MANAGER_B2, id, { runTx }),
    (err) => err.status === 403
  );

  const cancelled = await cancel(currentDb, ADMIN_USER(), id, { runTx });
  assert.equal(cancelled.data.status, 'CANCELLED');
  assert.equal(stockOf(currentDb, 'B1', 'SP1'), 10);

  await assert.rejects(
    updateCount(
      currentDb,
      MANAGER_B1,
      id,
      { items: [{ sku: 'SP1', countedQuantity: 5 }] },
      { runTx }
    ),
    (err) => err.status === 409 && err.code === 'AUDIT_ALREADY_LOCKED'
  );
});

test('M9–M10: route kiểm kê v1 có quyền inventory', () => {
  const router = createRouter();
  registerInventoryV1Routes(router);

  const list = router.list();
  assert.ok(list.includes('GET /api/v1/inventories/audits'));
  assert.ok(list.includes('GET /api/v1/inventories/audits/:id'));
  assert.ok(list.includes('POST /api/v1/inventories/audits'));
  assert.ok(list.includes('PATCH /api/v1/inventories/audits/:id'));
  assert.ok(list.includes('POST /api/v1/inventories/audits/:id/close'));
  assert.ok(list.includes('POST /api/v1/inventories/audits/:id/cancel'));

  const checks = [
    ['GET', '/api/v1/inventories/audits', undefined],
    ['GET', '/api/v1/inventories/audits/a1', 'a1'],
    ['POST', '/api/v1/inventories/audits', undefined],
    ['PATCH', '/api/v1/inventories/audits/a1', 'a1'],
    ['POST', '/api/v1/inventories/audits/a1/close', 'a1'],
    ['POST', '/api/v1/inventories/audits/a1/cancel', 'a1'],
  ];
  for (const [method, path, id] of checks) {
    const matched = router.match(method, path);
    assert.equal(matched.route.permission, 'inventory');
    assert.equal(matched.params?.id, id);
  }
});
