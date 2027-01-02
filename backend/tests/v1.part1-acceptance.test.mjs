import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import { createRouter } from '../src/http/router.mjs';
import { authenticate, signToken } from '../src/middleware/auth.mjs';
import { executeIdempotent } from '../src/v1/idempotency.mjs';
import { registerAuthV1Routes } from '../src/v1/auth.v1.routes.mjs';
import {
  approve,
  confirmImportV1,
  createImportV1,
  receive,
} from '../src/services/transfers.service.mjs';

const ADMIN = { role: 'ADMIN', staffId: null, name: 'Admin' };
const manager = (branchId) => ({
  role: 'MANAGER',
  staffRole: 'Quản lý',
  staffId: `st-${branchId}`,
  branchId,
  branchIds: [branchId],
  name: `Quản lý ${branchId}`,
});
const MANAGER_B2 = manager('B2');

/** Fake DB tối giản cho phiếu nhập/chuyển kho + bảng idempotency_keys. */
const createTxDb = () => {
  const branches = [
    { id: 'B1', name: 'Chi nhánh nhận' },
    { id: 'B2', name: 'Chi nhánh gửi' },
  ];
  const products = [
    {
      sku: 'SP1',
      name: 'Nước suối',
      unit: 'chai',
      price: 8000,
      category: 'Đồ uống',
      min_threshold: 5,
      barcode: null,
      capacity_weight: null,
      appearance_description: null,
      last_import_price: null,
    },
  ];
  const inventory = [
    { id: 'inv-b1-sp1', branch_id: 'B1', sku: 'SP1', quantity: 2, updated_at: new Date() },
    { id: 'inv-b2-sp1', branch_id: 'B2', sku: 'SP1', quantity: 10, updated_at: new Date() },
  ];
  const lots = [
    {
      id: 'lot-b2',
      branch_id: 'B2',
      sku: 'SP1',
      remaining_quantity: 10,
      expiry_date: null,
      created_at: new Date('2026-12-01T00:00:00Z'),
    },
  ];
  const transfers = [];
  const transferItems = [];
  const shortages = [];
  const idempotency = new Map();
  let itemSeq = 0;

  const inventoryRow = (row) => {
    if (!row) return null;
    const product = products.find((item) => item.sku === row.sku);
    return {
      ...row,
      name: product.name,
      unit: product.unit,
      price: product.price,
      category: product.category,
      min_threshold: product.min_threshold,
      barcode: product.barcode,
      capacity_weight: product.capacity_weight,
      appearance_description: product.appearance_description,
      last_import_price: product.last_import_price,
    };
  };

  const transferRow = (row) => {
    if (!row) return null;
    const from = branches.find((b) => b.id === row.from_branch_id);
    const to = branches.find((b) => b.id === row.to_branch_id);
    return {
      ...row,
      from_branch_name: from?.name ?? null,
      to_branch_name: to?.name ?? null,
    };
  };

  const db = {
    state: { inventory, lots, transfers, transferItems, idempotency },
    async get(sql, ...params) {
      if (sql.includes('FROM idempotency_keys')) {
        const row = idempotency.get(`${params[0]}|${params[1]}`);
        return row ? { ...row } : null;
      }
      if (sql.includes('FROM stock_transfers t') && sql.includes('WHERE t.id = ?')) {
        return transferRow(transfers.find((row) => row.id === params[0]) ?? null);
      }
      if (sql.startsWith('SELECT id FROM stock_transfers WHERE lower(code)')) {
        return transfers.find((row) => row.code.toLowerCase() === String(params[0]).toLowerCase()) ?? null;
      }
      if (sql.startsWith('SELECT * FROM branches WHERE id = ?')) {
        return branches.find((row) => row.id === params[0]) ?? null;
      }
      if (sql.includes('FROM products WHERE LOWER(sku) = LOWER(?)')) {
        return products.find((row) => row.sku.toLowerCase() === String(params[0]).toLowerCase()) ?? null;
      }
      if (sql.startsWith('SELECT * FROM products WHERE name = ?')) {
        return products.find((row) => row.name === params[0]) ?? null;
      }
      if (sql.includes('FROM inventory i') && sql.includes('JOIN products p')) {
        if (sql.includes('WHERE i.id = ?')) {
          return inventoryRow(inventory.find((row) => row.id === params[0]) ?? null);
        }
        if (sql.includes('WHERE i.branch_id = ? AND i.id = ?')) {
          return inventoryRow(
            inventory.find((row) => row.branch_id === params[0] && row.id === params[1]) ?? null
          );
        }
        if (sql.includes('WHERE i.branch_id = ? AND i.sku = ?')) {
          return inventoryRow(
            inventory.find((row) => row.branch_id === params[0] && row.sku === params[1]) ?? null
          );
        }
      }
      return null;
    },
    async all(sql, ...params) {
      if (sql.includes('FROM stock_transfer_items WHERE transfer_id = ?')) {
        return transferItems.filter((item) => item.transfer_id === params[0]);
      }
      if (sql.includes('FROM stock_transfer_shortage_lines')) return shortages;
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
      if (sql.startsWith('INSERT INTO idempotency_keys')) {
        const [id, key, serviceName, requestHash, status, expiresAt, createdAt] = params;
        const mapKey = `${key}|${serviceName}`;
        if (idempotency.has(mapKey)) throw new Error('UNIQUE idempotency key');
        idempotency.set(mapKey, {
          id,
          key,
          service_name: serviceName,
          request_hash: requestHash,
          status,
          response_status: null,
          response_payload: null,
          expires_at: expiresAt,
          created_at: createdAt,
        });
        return { changes: 1 };
      }
      if (sql.includes('response_status = ?, response_payload = ?')) {
        const [status, responseStatus, payload, id] = params;
        const row = [...idempotency.values()].find((item) => item.id === id);
        if (row) {
          row.status = status;
          row.response_status = responseStatus;
          row.response_payload = payload;
        }
        return { changes: row ? 1 : 0 };
      }
      if (sql.startsWith('UPDATE idempotency_keys SET status = ? WHERE id = ?')) {
        const [status, id] = params;
        const row = [...idempotency.values()].find((item) => item.id === id);
        if (row) row.status = status;
        return { changes: row ? 1 : 0 };
      }
      if (sql.startsWith('DELETE FROM idempotency_keys WHERE id = ?')) {
        const row = [...idempotency.entries()].find(([, item]) => item.id === params[0]);
        if (!row) return { changes: 0 };
        idempotency.delete(row[0]);
        return { changes: 1 };
      }
      if (sql.startsWith('INSERT INTO stock_transfers')) {
        const [
          id,
          code,
          type,
          status,
          fromBranchId,
          toBranchId,
          createdByName,
          handlerName,
          receiverName,
          handledByName,
          note,
          shortageNote,
          shortageReportedAt,
          createdAt,
        ] = params;
        transfers.push({
          id,
          code,
          type,
          status,
          from_branch_id: fromBranchId,
          to_branch_id: toBranchId,
          created_by_name: createdByName,
          handler_name: handlerName,
          receiver_name: receiverName,
          handled_by_name: handledByName,
          note,
          shortage_note: shortageNote,
          shortage_reported_at: shortageReportedAt,
          reject_reason: null,
          created_at: createdAt,
        });
        return { changes: 1 };
      }
      if (sql.startsWith('INSERT INTO stock_transfer_items')) {
        const [transferId, itemId, itemName, quantity, unit, importPrice, expiryDate] = params;
        transferItems.push({
          id: `ti-${++itemSeq}`,
          transfer_id: transferId,
          item_id: itemId,
          item_name: itemName,
          quantity,
          unit,
          import_price: importPrice,
          expiry_date: expiryDate,
        });
        return { changes: 1 };
      }
      if (sql.startsWith('UPDATE stock_transfers SET')) {
        const columns = [...sql.matchAll(/(\w+)\s*=\s*\?/g)].map((m) => m[1]);
        const id = params[params.length - 1];
        const row = transfers.find((item) => item.id === id);
        if (!row) return { changes: 0 };
        columns.forEach((column, index) => {
          row[column] = params[index];
        });
        return { changes: 1 };
      }
      if (sql.includes('UPDATE inventory SET quantity = quantity + ?')) {
        const [qty, , id] = params;
        const row = inventory.find((item) => item.id === id);
        if (!row) return { changes: 0 };
        row.quantity += qty;
        return { changes: 1 };
      }
      if (sql.includes('UPDATE inventory SET quantity = quantity - ?')) {
        const [qty, , id, min] = params;
        const row = inventory.find((item) => item.id === id);
        if (!row || row.quantity < min) return { changes: 0 };
        row.quantity -= qty;
        return { changes: 1 };
      }
      if (sql.startsWith('INSERT INTO inventory (id')) {
        const [id, branchId, sku, quantity, updatedAt] = params;
        inventory.push({ id, branch_id: branchId, sku, quantity, updated_at: updatedAt });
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
      if (sql.includes('UPDATE inventory_lots SET remaining_quantity = remaining_quantity - ?')) {
        const [qty, id, min] = params;
        const lot = lots.find((item) => item.id === id);
        if (!lot || lot.remaining_quantity < min) return { changes: 0 };
        lot.remaining_quantity -= qty;
        return { changes: 1 };
      }
      return { changes: 0 };
    },
  };
  return db;
};

const runTx = async (work) => work(currentDb);
let currentDb = null;

const stockOf = (db, branchId, sku) =>
  db.state.inventory.find((row) => row.branch_id === branchId && row.sku === sku)?.quantity;

/* 1. Logout thu hồi token ------------------------------------------------ */

const createAuthDb = () => ({
  async get(sql, ...params) {
    if (sql.startsWith('SELECT * FROM accounts WHERE user_id = ?')) {
      return params[0] === 'u1'
        ? { user_id: 'u1', staff_id: null, name: 'Admin', email: 'admin@storeops.vn', role: 'ADMIN', branch_id: null }
        : null;
    }
    if (sql.includes('SELECT logout_at FROM user_sessions')) {
      return params[0] === 'ses-active'
        ? { logout_at: null }
        : { logout_at: new Date('2027-01-02T00:00:00Z') };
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

test('P1 nghiệm thu: logout thu hồi token — authenticate và refresh từ chối session đã logout', async () => {
  const db = createAuthDb();

  // Session còn hiệu lực → đăng nhập được.
  const activeToken = signToken('u1', { role: 'ADMIN', storeId: null, sessionId: 'ses-active' });
  const auth = await authenticate(db, { headers: { authorization: `Bearer ${activeToken}` } });
  assert.equal(auth.id, 'u1');
  assert.equal(auth.role, 'ADMIN');

  // Session đã logout → access token bị từ chối 401.
  const loggedOutToken = signToken('u1', { role: 'ADMIN', storeId: null, sessionId: 'ses-logout' });
  await assert.rejects(
    () => authenticate(db, { headers: { authorization: `Bearer ${loggedOutToken}` } }),
    (err) => err.status === 401 && /đăng xuất/i.test(err.message)
  );

  // Refresh token của session đã logout cũng bị từ chối 401.
  const router = createRouter();
  registerAuthV1Routes(router);
  const matched = router.match('POST', '/api/v1/auth/refresh');
  assert.ok(matched.route);
  const refreshToken = signToken('u1', { typ: 'refresh', sessionId: 'ses-logout' });
  const req = Readable.from([Buffer.from(JSON.stringify({ refreshToken }), 'utf8')]);
  await assert.rejects(
    () => matched.route.handler({ db, req }),
    (err) => err.status === 401 && /đăng xuất/i.test(err.message)
  );
});

/* 2. Imports 2 bước + Idempotency-Key ------------------------------------ */

test('P1 nghiệm thu: imports 2 bước PENDING → RECEIVED, không cộng kho khi tạo, Idempotency-Key không tạo/cộng trùng', async () => {
  currentDb = createTxDb();
  const body = {
    storeId: 'B1',
    items: [{ sku: 'SP1', quantity: 5, unitCost: 4000, expiryDate: '2027-12-31' }],
    note: 'Nhập test',
  };

  const createKey = 'idem-import-create-1';
  const createPayload = { action: 'import-create', body };
  const created = await executeIdempotent(
    currentDb,
    { key: createKey, serviceName: 'InventoryService', payload: createPayload },
    () => createImportV1(currentDb, ADMIN, body, { runTx })
  );
  assert.equal(created.status, 201);
  assert.equal(created.data.type, 'IMPORT');
  assert.equal(created.data.status, 'PENDING');
  assert.match(created.data.code, /^PN-/);
  assert.equal(stockOf(currentDb, 'B1', 'SP1'), 2); // chưa cộng kho
  assert.equal(currentDb.state.lots.length, 1); // chưa tạo lô nhập
  const importId = created.data.id;

  // Gửi lại đúng key + payload → trả kết quả cũ, không tạo phiếu thứ 2.
  const replayedCreate = await executeIdempotent(
    currentDb,
    { key: createKey, serviceName: 'InventoryService', payload: createPayload },
    () => createImportV1(currentDb, ADMIN, body, { runTx })
  );
  assert.equal(replayedCreate.replayed, true);
  assert.equal(currentDb.state.transfers.length, 1);
  assert.equal(replayedCreate.data.id, importId);

  // Confirm phiếu → RECEIVED, cộng kho + tạo lô.
  const confirmKey = 'idem-import-confirm-1';
  const confirmPayload = { action: 'import-confirm', importId };
  const confirmed = await executeIdempotent(
    currentDb,
    { key: confirmKey, serviceName: 'InventoryService', payload: confirmPayload },
    () => confirmImportV1(currentDb, ADMIN, importId, { runTx })
  );
  assert.equal(confirmed.data.status, 'RECEIVED');
  assert.equal(stockOf(currentDb, 'B1', 'SP1'), 7);
  const importLot = currentDb.state.lots.find((lot) => lot.branch_id === 'B1');
  assert.ok(importLot);
  assert.equal(importLot.remaining_quantity, 5);
  assert.equal(importLot.source_transfer_id, importId);

  // Gửi lại confirm cùng key → không cộng kho lần 2.
  const replayedConfirm = await executeIdempotent(
    currentDb,
    { key: confirmKey, serviceName: 'InventoryService', payload: confirmPayload },
    () => confirmImportV1(currentDb, ADMIN, importId, { runTx })
  );
  assert.equal(replayedConfirm.replayed, true);
  assert.equal(stockOf(currentDb, 'B1', 'SP1'), 7);

  // Confirm lại với key mới → 409 vì phiếu đã RECEIVED.
  await assert.rejects(
    () => confirmImportV1(currentDb, ADMIN, importId, { runTx }),
    (err) => err.status === 409 && err.code === 'IMPORT_ALREADY_CONFIRMED'
  );
});

/* 3. Transfers approve/receive idempotent -------------------------------- */

const createTransferDb = () => {
  const db = createTxDb();
  db.state.transfers.push({
    id: 't1',
    code: 'TR-001',
    type: 'TRANSFER',
    status: 'PENDING',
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
  });
  db.state.transferItems.push({
    id: 'ti1',
    transfer_id: 't1',
    item_id: 'inv-b2-sp1',
    item_name: 'Nước suối',
    quantity: 5,
    unit: 'chai',
    import_price: null,
    expiry_date: null,
  });
  return db;
};

test('P1 nghiệm thu: transfers approve/receive idempotent — replay không trừ/cộng kho lần 2', async () => {
  currentDb = createTransferDb();

  const approveKey = 'idem-transfer-approve-1';
  const approvePayload = { action: 'transfer-approve', transferId: 't1' };
  const approved = await executeIdempotent(
    currentDb,
    { key: approveKey, serviceName: 'InventoryService', payload: approvePayload },
    () => approve(currentDb, MANAGER_B2, 't1', { runTx })
  );
  assert.equal(approved.data.status, 'APPROVED');
  assert.equal(stockOf(currentDb, 'B2', 'SP1'), 5);
  assert.equal(stockOf(currentDb, 'B1', 'SP1'), 2);

  // Replay approve cùng key → không trừ kho thêm.
  const replayedApprove = await executeIdempotent(
    currentDb,
    { key: approveKey, serviceName: 'InventoryService', payload: approvePayload },
    () => approve(currentDb, MANAGER_B2, 't1', { runTx })
  );
  assert.equal(replayedApprove.replayed, true);
  assert.equal(stockOf(currentDb, 'B2', 'SP1'), 5);
  assert.equal(currentDb.state.transfers[0].status, 'APPROVED');

  const receiveKey = 'idem-transfer-receive-1';
  const receivePayload = { action: 'transfer-receive', transferId: 't1' };
  const received = await executeIdempotent(
    currentDb,
    { key: receiveKey, serviceName: 'InventoryService', payload: receivePayload },
    () => receive(currentDb, manager('B1'), 't1', { runTx })
  );
  assert.equal(received.data.status, 'RECEIVED');
  assert.equal(stockOf(currentDb, 'B2', 'SP1'), 5);
  assert.equal(stockOf(currentDb, 'B1', 'SP1'), 7);

  // Replay receive cùng key → không cộng kho lần 2, lô đích vẫn 5.
  const replayedReceive = await executeIdempotent(
    currentDb,
    { key: receiveKey, serviceName: 'InventoryService', payload: receivePayload },
    () => receive(currentDb, manager('B1'), 't1', { runTx })
  );
  assert.equal(replayedReceive.replayed, true);
  assert.equal(stockOf(currentDb, 'B1', 'SP1'), 7);
  const destLot = currentDb.state.lots.find((lot) => lot.branch_id === 'B1');
  assert.equal(destLot.remaining_quantity, 5);

  // Receive lại với key mới → 409 (đã RECEIVED).
  await assert.rejects(
    () => receive(currentDb, manager('B1'), 't1', { runTx }),
    (err) => err.status === 409 && err.code === 'TRANSFER_ALREADY_PROCESSED'
  );
});
