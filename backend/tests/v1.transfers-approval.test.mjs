import assert from 'node:assert/strict';
import test from 'node:test';
import { createRouter } from '../src/http/router.mjs';
import { approve, getById, receive, reject } from '../src/services/transfers.service.mjs';
import { registerInventoryV1Routes } from '../src/v1/inventory.v1.routes.mjs';

const manager = (branchId) => ({
  role: 'MANAGER',
  staffRole: 'Quản lý',
  staffId: `st-${branchId}`,
  branchId,
  branchIds: [branchId],
  name: `Quản lý ${branchId}`,
});

const MANAGER_FROM = manager('B2'); // chi nhánh gửi
const MANAGER_TO = manager('B1'); // chi nhánh nhận
const runTx = async (work) => work(currentDb);

let currentDb = null;

const createTxDb = ({
  status = 'PENDING',
  sourceQty = 10,
  lineQty = 5,
  type = 'TRANSFER',
} = {}) => {
  const branches = [
    { id: 'B1', name: 'Chi nhánh nhận' },
    { id: 'B2', name: 'Chi nhánh gửi' },
  ];
  const transfers = [
    {
      id: 't1',
      code: 'TR-001',
      type,
      status,
      from_branch_id: 'B2',
      to_branch_id: 'B1',
      created_by_name: 'Nhân viên B2',
      handler_name: null,
      receiver_name: null,
      handled_by_name: null,
      note: null,
      shortage_note: null,
      shortage_reported_at: null,
      reject_reason: null,
      created_at: new Date('2026-12-16T01:00:00Z'),
    },
  ];
  const items = [
    {
      id: 'ti1',
      transfer_id: 't1',
      item_id: 'inv-b2-sp1',
      item_name: 'Nước suối',
      quantity: lineQty,
      unit: 'chai',
      import_price: null,
      expiry_date: null,
    },
  ];
  const products = [
    { sku: 'SP1', name: 'Nước suối', unit: 'chai', price: 8000, category: 'Đồ uống', min_threshold: 5 },
  ];
  const inventory = [
    {
      id: 'inv-b2-sp1',
      branch_id: 'B2',
      sku: 'SP1',
      quantity: sourceQty,
      updated_at: new Date(),
    },
    {
      id: 'inv-b1-sp1',
      branch_id: 'B1',
      sku: 'SP1',
      quantity: 2,
      updated_at: new Date(),
    },
  ];
  const lots = [
    {
      id: 'lot-b2',
      branch_id: 'B2',
      sku: 'SP1',
      remaining_quantity: sourceQty,
      expiry_date: null,
      created_at: new Date('2026-12-01T00:00:00Z'),
    },
  ];

  const inventoryRow = (row) => {
    if (!row) return null;
    const product = products.find((p) => p.sku === row.sku);
    return {
      ...row,
      name: product.name,
      unit: product.unit,
      price: product.price,
      category: product.category,
      min_threshold: product.min_threshold,
      barcode: null,
      capacity_weight: null,
      appearance_description: null,
      last_import_price: null,
    };
  };

  const db = {
    state: { transfers, inventory, lots },
    async get(sql, ...params) {
      if (sql.includes('FROM stock_transfers t') && sql.includes('WHERE t.id = ?')) {
        const row = transfers.find((t) => t.id === params[0]);
        if (!row) return null;
        const from = branches.find((b) => b.id === row.from_branch_id);
        const to = branches.find((b) => b.id === row.to_branch_id);
        return {
          ...row,
          from_branch_name: from?.name ?? null,
          to_branch_name: to?.name ?? null,
        };
      }
      if (sql.includes('FROM inventory i') && sql.includes('JOIN products p')) {
        if (sql.includes('WHERE i.id = ?')) {
          return inventoryRow(inventory.find((row) => row.id === params[0]) ?? null);
        }
        if (sql.includes('WHERE i.branch_id = ? AND i.sku = ?')) {
          return inventoryRow(
            inventory.find((row) => row.branch_id === params[0] && row.sku === params[1]) ?? null
          );
        }
      }
      if (sql.startsWith('SELECT * FROM products WHERE name = ?')) {
        return products.find((p) => p.name === params[0]) ?? null;
      }
      return null;
    },
    async all(sql, ...params) {
      if (sql.includes('FROM stock_transfer_items WHERE transfer_id = ?')) {
        return items.filter((item) => item.transfer_id === params[0]);
      }
      if (sql.includes('FROM stock_transfer_shortage_lines')) return [];
      if (sql.includes('FROM inventory_lots')) {
        return lots
          .filter(
            (lot) =>
              lot.branch_id === params[0] && lot.sku === params[1] && lot.remaining_quantity > 0
          )
          .sort((a, b) => a.created_at - b.created_at);
      }
      if (sql.includes('FROM accounts')) return [];
      return [];
    },
    async run(sql, ...params) {
      if (sql.includes('UPDATE inventory SET quantity = quantity - ?')) {
        const [qty, , id, min] = params;
        const row = inventory.find((r) => r.id === id);
        if (!row || row.quantity < min) return { changes: 0 };
        row.quantity -= qty;
        return { changes: 1 };
      }
      if (sql.includes('UPDATE inventory SET quantity = quantity + ?')) {
        const [qty, , id] = params;
        const row = inventory.find((r) => r.id === id);
        if (!row) return { changes: 0 };
        row.quantity += qty;
        return { changes: 1 };
      }
      if (sql.startsWith('INSERT INTO inventory (id')) {
        const [id, branchId, sku, quantity, updatedAt] = params;
        inventory.push({ id, branch_id: branchId, sku, quantity, updated_at: updatedAt });
        return { changes: 1 };
      }
      if (sql.startsWith('UPDATE stock_transfers SET')) {
        const columns = [...sql.matchAll(/(\w+)\s*=\s*\?/g)].map((m) => m[1]);
        const id = params[params.length - 1];
        const row = transfers.find((t) => t.id === id);
        if (!row) return { changes: 0 };
        columns.forEach((column, index) => {
          row[column] = params[index];
        });
        return { changes: 1 };
      }
      if (sql.includes('UPDATE inventory_lots SET remaining_quantity = remaining_quantity - ?')) {
        const [qty, id, min] = params;
        const lot = lots.find((l) => l.id === id);
        if (!lot || lot.remaining_quantity < min) return { changes: 0 };
        lot.remaining_quantity -= qty;
        return { changes: 1 };
      }
      if (sql.startsWith('INSERT INTO inventory_lots')) {
        const [id, branchId, sku, sourceTransferId, received, remaining, expiryDate] = params;
        lots.push({
          id,
          branch_id: branchId,
          sku,
          source_transfer_id: sourceTransferId,
          received_quantity: received,
          remaining_quantity: remaining,
          expiry_date: expiryDate,
          created_at: new Date(),
        });
        return { changes: 1 };
      }
      return { changes: 0 };
    },
  };
  return db;
};

const stockOf = (db, branchId, sku) =>
  db.state.inventory.find((r) => r.branch_id === branchId && r.sku === sku)?.quantity;

test('M12: duyệt phiếu PENDING → APPROVED, trừ kho chi nhánh gửi', async () => {
  currentDb = createTxDb();
  const result = await approve(currentDb, MANAGER_FROM, 't1', { runTx });

  assert.equal(result.data.status, 'APPROVED');
  assert.equal(result.data.handledByName, 'Quản lý B2');
  assert.equal(stockOf(currentDb, 'B2', 'SP1'), 5);
  assert.equal(stockOf(currentDb, 'B1', 'SP1'), 2); // chưa cộng kho nhận
});

test('M12: duyệt khi kho nguồn không đủ → 409, trạng thái không đổi', async () => {
  currentDb = createTxDb({ sourceQty: 2, lineQty: 5 });

  await assert.rejects(
    approve(currentDb, MANAGER_FROM, 't1', { runTx }),
    (err) => err.status === 409 && err.code === 'INSUFFICIENT_STOCK'
  );
  assert.equal(currentDb.state.transfers[0].status, 'PENDING');
  assert.equal(stockOf(currentDb, 'B2', 'SP1'), 2);
});

test('M12: từ chối thiếu lý do → 400; có lý do → REJECTED, không trừ kho', async () => {
  currentDb = createTxDb();

  await assert.rejects(
    reject(currentDb, MANAGER_FROM, 't1', {}, { runTx }),
    (err) => err.status === 400 && Boolean(err.fields?.reason)
  );

  const result = await reject(
    currentDb,
    MANAGER_FROM,
    't1',
    { reason: 'Hết hàng, không đủ giao' },
    { runTx }
  );
  assert.equal(result.data.status, 'REJECTED');
  assert.equal(result.data.rejectReason, 'Hết hàng, không đủ giao');
  assert.equal(result.data.handledByName, 'Quản lý B2');
  assert.equal(stockOf(currentDb, 'B2', 'SP1'), 10);
  assert.equal(stockOf(currentDb, 'B1', 'SP1'), 2);
});

test('M12: Manager chi nhánh khác không được duyệt / từ chối → 403', async () => {
  currentDb = createTxDb();

  await assert.rejects(
    approve(currentDb, MANAGER_TO, 't1', { runTx }),
    (err) => err.status === 403
  );
  await assert.rejects(
    reject(currentDb, MANAGER_TO, 't1', { reason: 'Không nhận' }, { runTx }),
    (err) => err.status === 403
  );
  assert.equal(currentDb.state.transfers[0].status, 'PENDING');
});

test('M12: nhận hàng phiếu PENDING → 409; phiếu APPROVED → RECEIVED, cộng kho đích', async () => {
  currentDb = createTxDb();

  await assert.rejects(
    receive(currentDb, MANAGER_TO, 't1', { runTx }),
    (err) => err.status === 409 && err.code === 'TRANSFER_NOT_APPROVED'
  );
  assert.equal(currentDb.state.transfers[0].status, 'PENDING');
  assert.equal(stockOf(currentDb, 'B1', 'SP1'), 2);

  // Chỉ chi nhánh nhận mới được xác nhận nhận hàng.
  await approve(currentDb, MANAGER_FROM, 't1', { runTx });
  await assert.rejects(
    receive(currentDb, MANAGER_FROM, 't1', { runTx }),
    (err) => err.status === 403
  );

  const result = await receive(currentDb, MANAGER_TO, 't1', { runTx });
  assert.equal(result.data.status, 'RECEIVED');
  assert.equal(stockOf(currentDb, 'B2', 'SP1'), 5);
  assert.equal(stockOf(currentDb, 'B1', 'SP1'), 7);

  // Lô hàng được chuyển từ chi nhánh gửi sang chi nhánh nhận.
  const sourceLot = currentDb.state.lots.find((l) => l.id === 'lot-b2');
  assert.equal(sourceLot.remaining_quantity, 5);
  const destLot = currentDb.state.lots.find((l) => l.branch_id === 'B1');
  assert.equal(destLot.remaining_quantity, 5);
});

test('M12: duyệt / từ chối lại phiếu đã xử lý → 409', async () => {
  currentDb = createTxDb();
  await approve(currentDb, MANAGER_FROM, 't1', { runTx });

  await assert.rejects(
    approve(currentDb, MANAGER_FROM, 't1', { runTx }),
    (err) => err.status === 409 && err.code === 'TRANSFER_ALREADY_PROCESSED'
  );
  await assert.rejects(
    reject(currentDb, MANAGER_FROM, 't1', { reason: 'Thử lại' }, { runTx }),
    (err) => err.status === 409 && err.code === 'TRANSFER_ALREADY_PROCESSED'
  );
  await assert.rejects(
    approve(currentDb, MANAGER_FROM, 't1', { runTx }),
    (err) => err.status === 409
  );
});

test('M12: phiếu nhập (IMPORT) không duyệt / từ chối qua endpoint chuyển kho → 400', async () => {
  currentDb = createTxDb({ type: 'IMPORT' });

  await assert.rejects(
    approve(currentDb, MANAGER_FROM, 't1', { runTx }),
    (err) => err.status === 400
  );
  await assert.rejects(
    reject(currentDb, MANAGER_FROM, 't1', { reason: 'Sai loại phiếu' }, { runTx }),
    (err) => err.status === 400
  );
});

test('M12: route v1 approve / reject / danh sách phiếu có quyền inventory', () => {
  const router = createRouter();
  registerInventoryV1Routes(router);

  const list = router.list();
  assert.ok(list.includes('GET /api/v1/inventories/transfers'));
  assert.ok(list.includes('POST /api/v1/inventories/transfers/:id/approve'));
  assert.ok(list.includes('POST /api/v1/inventories/transfers/:id/reject'));
  assert.ok(list.includes('GET /api/v1/inventories/transfers/:id'));
  assert.ok(list.includes('POST /api/v1/inventories/transfers/:id/receive'));

  for (const path of [
    '/api/v1/inventories/transfers',
    '/api/v1/inventories/transfers/t1/approve',
    '/api/v1/inventories/transfers/t1/reject',
  ]) {
    const method = path.endsWith('/transfers') ? 'GET' : 'POST';
    const matched = router.match(method, path);
    assert.equal(matched.route.permission, 'inventory');
    assert.equal(matched.params?.id, path.endsWith('/transfers') ? undefined : 't1');
  }

  for (const [method, path] of [
    ['GET', '/api/v1/inventories/transfers/t1'],
    ['POST', '/api/v1/inventories/transfers/t1/receive'],
  ]) {
    const matched = router.match(method, path);
    assert.equal(matched.route.permission, 'inventory');
    assert.equal(matched.params?.id, 't1');
  }
});

test('M12: chi tiết phiếu chuyển kho — Admin hoặc chi nhánh gửi/nhận xem được, chi nhánh khác 403, thiếu 404', async () => {
  currentDb = createTxDb({ status: 'APPROVED' });
  const admin = { role: 'ADMIN', staffId: null };

  const bySender = await getById(currentDb, MANAGER_FROM, 't1');
  assert.equal(bySender.data.id, 't1');
  assert.equal(bySender.data.status, 'APPROVED');

  const byReceiver = await getById(currentDb, MANAGER_TO, 't1');
  assert.equal(byReceiver.data.id, 't1');

  const byAdmin = await getById(currentDb, admin, 't1');
  assert.equal(byAdmin.data.id, 't1');

  await assert.rejects(
    getById(currentDb, manager('B3'), 't1'),
    (err) => err.status === 403
  );
  await assert.rejects(
    getById(currentDb, MANAGER_FROM, 'khong-co'),
    (err) => err.status === 404
  );
});
