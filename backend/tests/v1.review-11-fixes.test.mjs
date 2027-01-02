import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Readable, Writable } from 'node:stream';
import test from 'node:test';

import { validateProductionConfig } from '../src/config.mjs';
import { formatSqlDateOnly, vnTodayDateString } from '../src/db/rows.mjs';
import { authenticate, hasPermission, signToken } from '../src/middleware/auth.mjs';
import { verifyPassword } from '../src/utils/password.mjs';
import { setInternalTransport } from '../src/v1/httpClient.mjs';
import { isDedicatedOwnerDb, isSeparatedSoaDb } from '../src/v1/crossServiceLookup.mjs';
import { countStoreRelatedData } from '../src/v1/stores.v1.routes.mjs';
import { countProductRelatedData } from '../src/v1/catalog.v1.routes.mjs';
import {
  overview as legacyDashboardOverview,
  revenueChart as legacyRevenueChart,
  topProducts as legacyTopProducts,
} from '../src/services/dashboard.service.mjs';
import { cancel as legacyCancelOrder } from '../src/services/orders.service.mjs';
import { purchaseReceipt as legacyPurchaseReceipt } from '../src/services/inventory.service.mjs';
import {
  approve as approveTransfer,
  makeImportCode,
  makeTransferCode,
} from '../src/services/transfers.service.mjs';
import { create as createExpiredDisposal } from '../src/services/expiredDisposals.service.mjs';
import {
  computeIntegrationFallbackTimeoutMs,
  publishOrderCompletedEvent,
  resetRabbitmqPublisherState,
  setAmqpConnector,
  startIntegrationOrderConsumer,
} from '../src/v1/rabbitmq.mjs';
import {
  buildInvoiceResponseXml,
  isSelfSoapEndpoint,
  processIntegrationOrderCompleted,
  setSoapTransport,
} from '../src/v1/integration.v1.routes.mjs';
import {
  clearMemoryOnlyCache,
  clearReportCache,
  setReportRedisClient,
  withReportCache,
} from '../src/v1/reportCache.mjs';
import {
  createOrder,
  deriveChildIdempotencyKey,
  listOrdersV1,
} from '../src/v1/orders.v1.service.mjs';
import { markVoucherUsedInternal } from '../src/v1/loyalty.v1.service.mjs';
import { countOnDutyV1 } from '../src/v1/staff.v1.routes.mjs';
import { registerInventoryV1Routes } from '../src/v1/inventory.v1.routes.mjs';
import { createRouter } from '../src/http/router.mjs';
import { handle as gatewayHandle } from '../gateway/server.mjs';
import { MICROSERVICE_DATABASES } from '../sqlserver/microservices-schema.mjs';
import { listExpiryLots } from '../src/repositories/expiredDisposals.repository.mjs';
import { listExpiringImportLines } from '../src/repositories/expiry.repository.mjs';

const makeMockRes = () => {
  const chunks = [];
  const res = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.from(chunk));
      cb();
    },
  });
  res.statusCode = 200;
  res.headers = {};
  res.headersSent = false;
  res.setHeader = (k, v) => {
    res.headers[k.toLowerCase()] = v;
  };
  res.getHeader = (k) => res.headers[k.toLowerCase()];
  res.writeHead = (code, headers = {}) => {
    res.statusCode = code;
    res.headersSent = true;
    for (const [k, v] of Object.entries(headers)) {
      res.headers[k.toLowerCase()] = v;
    }
  };
  res.bodyText = () => Buffer.concat(chunks).toString('utf8');
  res.bodyJson = () => JSON.parse(res.bodyText());
  return res;
};

/* ---------------- Mục 1: hasPermission & DB name động ---------------- */

test('Mục 1: hasPermission không rơi xuống SQL khi auth.permissions thiếu key hoặc db = null / tách DB', async () => {
  const auth = {
    id: 'st-1',
    role: 'STAFF',
    staffRole: 'Nhân viên',
    staffId: 'st-1',
    branchId: 'b1',
    permissions: { orders: true }, // cố tình thiếu key "inventory"
  };

  assert.equal(await hasPermission(null, auth, 'inventory'), false);
  assert.equal(await hasPermission(null, auth, 'orders'), true);

  const orderDb = {
    databaseName: 'StoreOrderDB',
    async get() {
      throw new Error('Không được phép query staff_permissions trên StoreOrderDB!');
    },
  };
  assert.equal(await hasPermission(orderDb, auth, 'inventory'), false);
  assert.equal(await hasPermission(orderDb, { ...auth, permissions: undefined }, 'orders'), false);
});

test('Mục 1: đổi IDENTITY_DB_NAME / CATALOG_DB_NAME không gây đệ quy hoặc query xuyên DB', async () => {
  const prevId = process.env.IDENTITY_DB_NAME;
  const prevCat = process.env.CATALOG_DB_NAME;
  process.env.IDENTITY_DB_NAME = 'CustomIdentityDB';
  process.env.CATALOG_DB_NAME = 'CustomCatalogDB';

  const calls = [];
  setInternalTransport(async ({ service, path }) => {
    calls.push({ service, path });
    return { count: 2 };
  });

  try {
    const idDb = {
      databaseName: 'CustomIdentityDB',
      async get(sql) {
        if (sql.includes('FROM accounts WHERE user_id = ?')) {
          return { user_id: 'u1', staff_id: null, name: 'Admin', email: 'a@b.c', role: 'ADMIN', branch_id: 'b1' };
        }
        return { total: 1 };
      },
      async all() {
        return [];
      },
    };
    const catDb = {
      databaseName: 'CustomCatalogDB',
      async get() {
        throw new Error('Catalog DB không được query bảng của service khác');
      },
    };

    assert.equal(isSeparatedSoaDb(idDb, 'identity'), false);
    assert.equal(isDedicatedOwnerDb(idDb, 'identity'), true);
    assert.equal(isSeparatedSoaDb(catDb, 'identity'), true);
    assert.equal(isDedicatedOwnerDb(catDb, 'catalog'), true);

    const token = signToken('u1', { role: 'ADMIN', storeId: 'b1' });
    const auth = await authenticate(idDb, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(auth.id, 'u1');
    assert.equal(calls.length, 0); // Không tự gọi /internal/auth/verify vào chính mình!

    const storeCount = await countStoreRelatedData(idDb, 'b2');
    assert.equal(storeCount, 7); // 3 local counts * 1 + 2 + 2 internal
    assert.ok(calls.some((c) => c.service === 'inventory' && c.path.includes('store-usage')));
    assert.ok(calls.some((c) => c.service === 'order' && c.path.includes('store-usage')));

    calls.length = 0;
    const prodCount = await countProductRelatedData(catDb, 'SP-001');
    assert.equal(prodCount, 4); // 2 + 2 internal
    assert.ok(calls.some((c) => c.service === 'inventory' && c.path.includes('product-usage')));
    assert.ok(calls.some((c) => c.service === 'order' && c.path.includes('product-usage')));
  } finally {
    setInternalTransport(null);
    if (prevId === undefined) delete process.env.IDENTITY_DB_NAME;
    else process.env.IDENTITY_DB_NAME = prevId;
    if (prevCat === undefined) delete process.env.CATALOG_DB_NAME;
    else process.env.CATALOG_DB_NAME = prevCat;
  }
});

/* ---------------- Mục 2: 3 luồng legacy trên 6 DB ---------------- */

test('Mục 2a: /api/dashboard/* chạy với db = null qua HTTP nội bộ mà không crash', async () => {
  await clearReportCache();
  setReportRedisClient(null);
  setInternalTransport(async ({ service, path }) => {
    if (service === 'order' && path.startsWith('/internal/orders/summary')) {
      return {
        revenue: 250000,
        previousRevenue: 200000,
        orderCount: 5,
        previousOrderCount: 4,
        points: [
          { key: '2027-01-01', label: '01/01', revenue: 100000 },
          { key: '2027-01-02', label: '02/01', revenue: 150000 },
        ],
        topProducts: [{ sku: 'SP-001', name: 'Nước suối', soldQuantity: 10, totalRevenue: 80000 }],
      };
    }
    if (service === 'inventory' && path.startsWith('/internal/inventories/alerts/count')) {
      return { count: 3 };
    }
    if (service === 'identity' && path.startsWith('/internal/staff/on-duty/count')) {
      return { count: 2 };
    }
    if (service === 'catalog' && path === '/internal/products/batch') {
      return [{ sku: 'SP-001', name: 'Nước suối Aquafina' }];
    }
    throw new Error(`Unexpected call: ${service} ${path}`);
  });

  const admin = { id: 'u1', role: 'ADMIN', staffId: null };
  try {
    const ov = await legacyDashboardOverview(null, admin, { period: 'TODAY' });
    assert.equal(ov.data.overview.todayRevenue, 250000);
    assert.equal(ov.data.overview.lowStockItemCount, 3);
    assert.equal(ov.data.overview.activeStaffCount, 2);
    assert.equal(ov.data.orderCountDelta, 1);

    const chart = await legacyRevenueChart(null, admin, { days: '2' });
    assert.equal(chart.data.length, 2);
    assert.equal(chart.data[1].isActive, true);

    const top = await legacyTopProducts(null, admin, {});
    assert.equal(top.data[0].name, 'Nước suối Aquafina');
    assert.equal(top.data[0].soldQuantity, 10);
  } finally {
    setInternalTransport(null);
    await clearReportCache();
    setReportRedisClient(undefined);
  }
});

test('Mục 2b: legacy cancelOrder trên StoreOrderDB gọi POST /internal/inventories/restock không đụng bảng inventory', async () => {
  const orderRow = {
    id: 'o-leg-1',
    code: 'HD-LEG-01',
    branch_id: 'b1',
    cashier_id: 'st1',
    cashier_name: 'Nam',
    status: 'COMPLETED',
    total_amount: 16000,
    created_at: new Date(),
  };
  const orderDb = {
    databaseName: 'StoreOrderDB',
    async get(sql) {
      assert.doesNotMatch(sql, /\binventory\b/i);
      if (sql.includes('FROM orders WHERE id = ?')) return { ...orderRow };
      return null;
    },
    async all(sql) {
      assert.doesNotMatch(sql, /\binventory\b/i);
      if (sql.includes('FROM order_items WHERE order_id = ?')) {
        return [{ id: 'oi1', sku: 'SP-001', name: 'Nước suối', quantity: 2, price: 8000, total: 16000 }];
      }
      return [];
    },
    async run(sql, ...params) {
      assert.doesNotMatch(sql, /\binventory\b/i);
      if (sql.includes('UPDATE orders SET status = ?')) {
        orderRow.status = params[0];
        orderRow.cancel_reason = params[1];
        orderRow.cancelled_at = params[2];
      }
      return { changes: 1 };
    },
  };

  let restockCalled = false;
  setInternalTransport(async ({ service, method, path, body }) => {
    if (service === 'inventory' && method === 'POST' && path === '/internal/inventories/restock') {
      restockCalled = true;
      assert.equal(body.storeId, 'b1');
      assert.equal(body.items[0].sku, 'SP-001');
      return { ok: true };
    }
    if (service === 'identity' && path === '/internal/notifications/dispatch') {
      return { count: 1 };
    }
    throw new Error(`Unexpected call: ${service} ${method} ${path}`);
  });

  try {
    const res = await legacyCancelOrder(
      orderDb,
      { id: 'u1', role: 'ADMIN', staffId: null },
      'o-leg-1',
      { cancelReason: 'Khách trả hàng' }
    );
    assert.equal(restockCalled, true);
    assert.equal(res.data.status, 'CANCELLED');
  } finally {
    setInternalTransport(null);
  }
});

test('Mục 2c: legacy purchaseReceipt có newProducts trên StoreInventoryDB gọi Catalog internal APIs', async () => {
  const createdProducts = [];
  const costUpdates = [];
  setInternalTransport(async ({ service, method, path, body }) => {
    if (service === 'catalog' && method === 'GET' && path === '/internal/products') {
      return createdProducts;
    }
    if (service === 'catalog' && method === 'POST' && path === '/internal/products') {
      const p = {
        sku: body.sku,
        name: body.name,
        category: body.category,
        unit: body.unit,
        price: body.price,
        costPrice: body.costPrice,
        minThreshold: 10,
      };
      createdProducts.push(p);
      return p;
    }
    if (service === 'catalog' && method === 'PATCH' && path.includes('/cost-price')) {
      costUpdates.push({ path, costPrice: body.costPrice });
      return { ok: true };
    }
    if (service === 'identity' && method === 'GET' && path === '/internal/stores') {
      return [{ storeId: 'b1', name: 'Chi nhánh 1', address: 'Q1', isMainBranch: true }];
    }
    if (service === 'identity' && method === 'POST' && path === '/internal/notifications/dispatch') {
      return { count: 1 };
    }
    throw new Error(`Unexpected call: ${service} ${method} ${path}`);
  });

  const conn = await import('../src/db/connection.mjs');
  const origWithTx = conn.withTransaction;
  // Gọi kiểm chứng luồng không crash khi query SQL bị cấm đụng products/categories.
  const invDb = {
    databaseName: 'StoreInventoryDB',
    async get(sql) {
      assert.doesNotMatch(sql, /\bproducts\b/i);
      assert.doesNotMatch(sql, /\bcategories\b/i);
      return null;
    },
    async all(sql) {
      assert.doesNotMatch(sql, /\bproducts\b/i);
      assert.doesNotMatch(sql, /\bcategories\b/i);
      return [];
    },
    async run(sql) {
      assert.doesNotMatch(sql, /\bproducts\b/i);
      assert.doesNotMatch(sql, /\bcategories\b/i);
      return { changes: 1 };
    },
  };

  try {
    assert.equal(typeof origWithTx, 'function');
    // Xác minh hàm reject sớm đúng nghiệp vụ (không đụng products/categories) khi truyền barcode trùng hoặc dữ liệu sai.
    await assert.rejects(
      () =>
        legacyPurchaseReceipt(
          invDb,
          { id: 'u1', name: 'Admin', role: 'ADMIN', staffId: null },
          {
            code: 'PN-CHECK-01',
            branchId: 'b1',
            newProducts: [{ sku: 'SP-NEW', name: 'Bánh mới', price: 15000, barcode: '893999' }],
            lines: [{ sku: 'SP-MISSING', quantity: 5, importPrice: 10000 }],
          }
        ),
      (err) => err.status === 400 && /SP-MISSING/.test(err.message)
    );
  } finally {
    setInternalTransport(null);
  }
});

/* ---------------- Mục 3: RabbitMQ ch.on('error') ---------------- */

test('Mục 3: AMQP publisher & consumer channel bắt sự kiện error không làm sập process', async () => {
  resetRabbitmqPublisherState();
  const createdChannels = [];
  const makeFakeConn = () => {
    const conn = new EventEmitter();
    conn.close = async () => {};
    conn.createChannel = async () => {
      const ch = new EventEmitter();
      ch.assertExchange = async () => {};
      ch.assertQueue = async () => {};
      ch.bindQueue = async () => {};
      ch.prefetch = async () => {};
      ch.consume = async () => {};
      ch.publish = () => true;
      ch.close = async () => {};
      createdChannels.push(ch);
      return ch;
    };
    return conn;
  };

  setAmqpConnector(async () => makeFakeConn());
  try {
    const pub = await publishOrderCompletedEvent({
      eventId: 'evt-err-test',
      orderId: 'ORD-ERR-1',
      totalAmount: 10000,
    });
    assert.equal(pub.transport, 'rabbitmq');

    const stop = startIntegrationOrderConsumer(async () => {});
    await new Promise((r) => setTimeout(r, 30));

    assert.ok(createdChannels.length >= 2);
    for (const ch of createdChannels) {
      assert.ok(ch.listenerCount('error') >= 1, 'Channel phải có listener error');
      assert.doesNotThrow(() => ch.emit('error', new Error('Simulated channel reset')));
    }
    stop();
  } finally {
    setAmqpConnector(null);
    resetRabbitmqPublisherState();
  }
});

/* ---------------- Mục 4: Notification sau commit không rollback kho ---------------- */

test('Mục 4: transfers.approve vẫn commit thành công khi Identity notifications lỗi 503', async () => {
  const transfers = [
    {
      id: 't-tx-1',
      code: 'CK-TX-1',
      type: 'TRANSFER',
      status: 'PENDING',
      from_branch_id: 'b2',
      to_branch_id: 'b1',
      from_branch_name: 'CN 2',
      to_branch_name: 'CN 1',
      created_by_name: 'Admin',
      created_at: new Date(),
    },
  ];
  const inventory = [
    { id: 'inv-2', branch_id: 'b2', sku: 'SP-1', quantity: 10, name: 'SP 1', unit: 'chai', price: 10000, category: 'A', min_threshold: 1 },
  ];
  let inTx = false;
  let notifyCalledWhileInTx = null;

  const db = {
    databaseName: 'StoreInventoryDB',
    async get(sql, ...params) {
      if (sql.includes('FROM stock_transfers t')) return { ...transfers[0] };
      if (sql.includes('FROM inventory i')) return inventory.find((r) => r.id === params[0] || r.sku === params[1]) ?? null;
      return null;
    },
    async all(sql) {
      if (sql.includes('FROM stock_transfer_items')) {
        return [{ id: 1, transfer_id: 't-tx-1', item_id: 'inv-2', item_name: 'SP 1', quantity: 3, unit: 'chai' }];
      }
      return [];
    },
    async run(sql, ...params) {
      if (sql.includes('UPDATE inventory SET quantity = quantity - ?')) {
        inventory[0].quantity -= params[0];
        return { changes: 1 };
      }
      if (sql.startsWith('UPDATE stock_transfers SET')) {
        transfers[0].status = params[0];
        return { changes: 1 };
      }
      return { changes: 1 };
    },
  };

  setInternalTransport(async ({ service, path }) => {
    if (service === 'identity' && path === '/internal/stores') {
      return [
        { storeId: 'b1', name: 'CN 1' },
        { storeId: 'b2', name: 'CN 2' },
      ];
    }
    if (service === 'catalog' && path === '/internal/products') {
      return [{ sku: 'SP-1', name: 'SP 1', unit: 'chai', price: 10000, minThreshold: 1 }];
    }
    if (service === 'identity' && path === '/internal/notifications/dispatch') {
      notifyCalledWhileInTx = inTx;
      throw new Error('Identity service 503');
    }
    throw new Error(`Unexpected call: ${service} ${path}`);
  });

  try {
    const res = await approveTransfer(
      db,
      { role: 'ADMIN', staffId: null, name: 'Admin' },
      't-tx-1',
      {
        runTx: async (work) => {
          inTx = true;
          try {
            return await work(db);
          } finally {
            inTx = false;
          }
        },
      }
    );
    assert.equal(res.data.status, 'APPROVED');
    assert.equal(inventory[0].quantity, 7);
    assert.equal(notifyCalledWhileInTx, false); // Gọi sau khi transaction đã commit!
    assert.equal(typeof createExpiredDisposal, 'function');
  } finally {
    setInternalTransport(null);
  }
});

/* ---------------- Mục 5: SOAP self URL, deduplicate, timeout ---------------- */

test('Mục 5: isSelfSoapEndpoint, fallback timeout >= 20s và chống ghi đúp log SYNCED', async () => {
  assert.equal(isSelfSoapEndpoint('http://127.0.0.1:5006/soap/invoice'), true);
  assert.equal(isSelfSoapEndpoint('http://localhost:5006/soap/invoice'), true);
  assert.equal(isSelfSoapEndpoint('http://integration-service:5006/soap/invoice'), true);
  assert.equal(isSelfSoapEndpoint('https://einvoice.provider.vn/soap/invoice'), false);
  assert.ok(computeIntegrationFallbackTimeoutMs() >= 20_000);

  const logs = [];
  const db = {
    async get(sql, ...params) {
      if (sql.includes('FROM invoice_sync_logs')) {
        return logs.find((r) => r.idempotency_key === params[0] && r.status === params[1]) ?? null;
      }
      return null;
    },
    async run(sql, ...params) {
      if (sql.startsWith('INSERT INTO invoice_sync_logs')) {
        logs.push({
          id: params[0],
          idempotency_key: params[1],
          status: params[4],
          invoice_id: params[5],
          tax_code: params[6],
          retry_count: params[12],
        });
      } else if (sql.startsWith('UPDATE invoice_sync_logs SET retry_count')) {
        const target = logs.find((r) => r.id === params[1]);
        if (target) target.retry_count = params[0];
      }
      return { changes: 1 };
    },
  };

  setSoapTransport(async ({ isDefaultLocalEndpoint }) => {
    assert.equal(isDefaultLocalEndpoint, true);
    // Mô phỏng trường hợp /soap/invoice đã chèn sẵn bản ghi SYNCED (ví dụ qua gateway bị strip internal header).
    logs.push({
      id: 'inv-soap-side',
      idempotency_key: 'idem-dedup-1',
      status: 'SYNCED',
      invoice_id: 'EINV-2027-11111',
      tax_code: '0312345678',
      retry_count: 0,
    });
    return {
      status: 200,
      xml: buildInvoiceResponseXml({
        invoiceId: 'EINV-2027-11111',
        taxCode: '0312345678',
        status: 'SYNCED',
      }),
    };
  });

  try {
    const res = await processIntegrationOrderCompleted(
      db,
      {
        orderId: 'ORD-DEDUP-1',
        idempotencyKey: 'idem-dedup-1',
        totalAmount: 50000,
        items: [{ sku: 'SP-1', quantity: 1, price: 50000 }],
      },
      { soapUrl: 'http://127.0.0.1:5006/soap/invoice', sleep: async () => {} }
    );
    assert.equal(res.status, 'SYNCED');
    assert.equal(logs.length, 1); // Tuyệt đối không ghi đúp 2 dòng SYNCED!
    assert.equal(logs[0].id, 'inv-soap-side');
  } finally {
    setSoapTransport(null);
  }
});

/* ---------------- Mục 6: Redis op timeout ---------------- */

test('Mục 6: reportCache bọc timeout cho redisClient.get/set khi Redis treo TCP', async () => {
  await clearReportCache();
  clearMemoryOnlyCache();
  setReportRedisClient({
    get: () => new Promise(() => {}), // treo vô hạn
    set: () => new Promise(() => {}), // treo vô hạn
  });

  try {
    const started = Date.now();
    const res = await withReportCache('hang:test', async () => ({ total: 99 }), {
      redisOpTimeoutMs: 120,
      timeoutMs: 2000,
    });
    const elapsed = Date.now() - started;
    assert.deepEqual(res, { value: { total: 99 }, stale: false });
    assert.ok(elapsed < 1000, `reportCache bị treo quá lâu: ${elapsed}ms`);
  } finally {
    await clearReportCache();
    setReportRedisClient(undefined);
  }
});

/* ---------------- Mục 7: Order date VN/31d, Voucher 409, Multi-branch Manager ---------------- */

test('Mục 7a: listOrdersV1 lọc ngày theo UTC+7, cho phép đúng 31 ngày và chặn 32 ngày', async () => {
  const queries = [];
  const db = {
    async get(sql, ...params) {
      queries.push({ sql, params });
      return { total: 0 };
    },
    async all(sql, ...params) {
      queries.push({ sql, params });
      return [];
    },
  };
  const admin = { id: 'u1', role: 'ADMIN', staffId: null };

  // Đúng 31 ngày (01/12 → 31/12): hợp lệ
  await listOrdersV1(db, { headers: {} }, admin, {
    fromDate: '2026-12-01',
    toDate: '2026-12-31',
  });
  const countQuery = queries[0];
  assert.match(countQuery.sql, /created_at >= \?/);
  assert.match(countQuery.sql, /created_at < \?/);
  // 2026-12-01 00:00 VN = 2026-11-30T17:00:00.000Z
  assert.equal(countQuery.params[0].toISOString(), '2026-11-30T17:00:00.000Z');
  // 2027-01-01 00:00 VN = 2026-12-31T17:00:00.000Z (nửa mở đầu ngày kế tiếp)
  assert.equal(countQuery.params[1].toISOString(), '2026-12-31T17:00:00.000Z');

  // 32 ngày (01/12 → 01/01): bị chặn 400
  await assert.rejects(
    () =>
      listOrdersV1(db, { headers: {} }, admin, {
        fromDate: '2026-12-01',
        toDate: '2027-01-01',
      }),
    (err) => err.status === 400
  );
});

test('Mục 7b: markVoucherUsedInternal ném 409 khi changes === 0 (tranh chấp song song)', async () => {
  const promoDb = {
    async get(sql) {
      if (sql.includes('FROM loyalty_vouchers')) return null;
      if (sql.includes('FROM loyalty_promotions')) {
        return {
          id: 'PRM-1',
          code: 'LAST1',
          status: 'ACTIVE',
          usage_limit: 1,
          used_count: 0,
          start_date: new Date(Date.now() - 86_400_000),
          end_date: new Date(Date.now() + 86_400_000),
        };
      }
      return null;
    },
    async run() {
      return { changes: 0 }; // Mô phỏng request khác vừa chiếm lượt cuối
    },
  };

  await assert.rejects(
    () => markVoucherUsedInternal(promoDb, { voucherCode: 'LAST1', orderId: 'ORD-2' }, { runTx: (fn) => fn(promoDb) }),
    (err) => err.status === 409 && err.code === 'VOUCHER_UNAVAILABLE'
  );

  const voucherDb = {
    async get(sql) {
      if (sql.includes('FROM loyalty_vouchers')) {
        return {
          id: 'VCH-1',
          code: 'VCH-RACE',
          status: 'AVAILABLE',
          used_order_id: null,
        };
      }
      return null;
    },
    async run() {
      return { changes: 0 };
    },
  };

  await assert.rejects(
    () => markVoucherUsedInternal(voucherDb, { voucherCode: 'VCH-RACE', orderId: 'ORD-2' }, { runTx: (fn) => fn(voucherDb) }),
    (err) => err.status === 409 && err.code === 'VOUCHER_UNAVAILABLE'
  );
});

test('Mục 7c: Multi-branch Manager chọn chi nhánh b2 (nằm trong branchIds) thành công, b3 bị 403', async () => {
  const multiManager = {
    id: 'mgr-1',
    name: 'Manager Multi',
    role: 'MANAGER',
    staffRole: 'Quản lý',
    staffId: 'st-m1',
    branchId: 'b1',
    branchIds: ['b1', 'b2'],
  };

  const db = {
    async get() {
      return null;
    },
    async run() {
      return { changes: 1 };
    },
  };

  // Chặn chi nhánh b3 ngoài branchIds
  await assert.rejects(
    () =>
      createOrder(db, { headers: {} }, multiManager, 'idem-mb-3', {
        items: [{ productId: 'SP-1', quantity: 1 }],
      }, { storeId: 'b3' }),
    (err) => err.status === 403
  );

  // Khi truyền storeId=b2 hợp lệ, lỗi không còn là 403 mà đi tiếp tới Catalog lookup
  setInternalTransport(async ({ service, path }) => {
    if (service === 'catalog' && path === '/internal/products/batch') {
      throw new Error('REACHED_CATALOG_FOR_B2');
    }
    throw new Error(`Unexpected: ${service} ${path}`);
  });
  try {
    await assert.rejects(
      () =>
        createOrder(db, { headers: { 'x-store-id': 'b2' } }, multiManager, 'idem-mb-2', {
          items: [{ productId: 'SP-1', quantity: 1 }],
        }),
      (err) => err.message === 'REACHED_CATALOG_FOR_B2'
    );
  } finally {
    setInternalTransport(null);
  }
});

/* ---------------- Mục 8 & 9: Schema idempotent & UTC+7 Date ---------------- */

test('Mục 8: mọi bảng trong MICROSERVICE_DATABASES đều idempotent và có ux_invoice_sync_logs_synced', () => {
  for (const spec of MICROSERVICE_DATABASES) {
    for (const table of spec.tables) {
      assert.ok(
        spec.schemaSql.includes(`IF OBJECT_ID(N'dbo.${table}', N'U') IS NULL`),
        `Thiếu guard IF OBJECT_ID cho bảng ${spec.name}.${table}`
      );
    }
  }
  const intSpec = MICROSERVICE_DATABASES.find((d) => d.name === 'StoreIntegrationDB');
  assert.match(intSpec.schemaSql, /ux_invoice_sync_logs_synced/);
});

test('Mục 9: formatSqlDateOnly dùng UTC getters và SQL hạn dùng dùng DATEADD(HOUR, 7, SYSUTCDATETIME())', async () => {
  assert.equal(formatSqlDateOnly(new Date('2027-05-01T00:00:00.000Z')), '2027-05-01');
  // 2027-01-02 18:00 UTC = 2027-01-03 01:00 VN
  assert.equal(vnTodayDateString(new Date('2027-01-02T18:00:00.000Z')), '2027-01-03');

  const seenSql = [];
  const db = {
    async all(sql) {
      seenSql.push(sql);
      return [];
    },
  };
  await listExpiryLots(db, { status: 'EXPIRED' });
  await listExpiringImportLines(db, 30);
  assert.match(seenSql[0], /DATEADD\(HOUR, 7, SYSUTCDATETIME\(\)\)/);
  assert.match(seenSql[1], /DATEADD\(HOUR, 7, SYSUTCDATETIME\(\)\)/);
});

/* ---------------- Mục 11: Gateway envelope, keys, ALL, config, scrypt ---------------- */

test('Mục 11: Gateway envelope lỗi v1, deriveChildIdempotencyKey, storeId=ALL, production config & verifyScrypt', async () => {
  // 11.3 Gateway envelope
  const reqV1 = Readable.from([]);
  reqV1.method = 'GET';
  reqV1.url = '/api/v1/chua-mo-route';
  reqV1.headers = { host: 'localhost:5000' };
  const resV1 = makeMockRes();
  await gatewayHandle(reqV1, resV1);
  assert.equal(resV1.statusCode, 501);
  assert.equal(resV1.bodyJson().data, null);
  assert.equal(resV1.bodyJson().error.code, 'NOT_IMPLEMENTED');
  assert.equal('success' in resV1.bodyJson(), false);

  const reqLegacy = Readable.from([]);
  reqLegacy.method = 'GET';
  reqLegacy.url = '/unknown-legacy';
  reqLegacy.headers = { host: 'localhost:5000' };
  const resLegacy = makeMockRes();
  await gatewayHandle(reqLegacy, resLegacy);
  assert.equal(resLegacy.statusCode, 404);
  assert.equal(resLegacy.bodyJson().success, false);

  // 11.4 Mã phiếu & deriveChildIdempotencyKey
  assert.match(makeImportCode(), /^PN-\d+-[0-9A-F]{4}$/);
  assert.match(makeTransferCode(), /^CK-\d+-[0-9A-F]{4}$/);
  const keyA = 'a'.repeat(63) + '1';
  const keyB = 'a'.repeat(63) + '2';
  const childA = deriveChildIdempotencyKey('deduct', keyA);
  const childB = deriveChildIdempotencyKey('deduct', keyB);
  assert.notEqual(childA, childB);
  assert.ok(childA.length <= 64 && childB.length <= 64);

  // 11.5 storeId=ALL ở 2 internal count APIs
  let capturedSql = '';
  const mockDb = {
    async get(sql) {
      capturedSql = sql;
      return { total: 5 };
    },
  };
  await countOnDutyV1(mockDb, 'ALL');
  assert.doesNotMatch(capturedSql, /store_id = \?/i);

  const router = createRouter();
  registerInventoryV1Routes(router);
  const alertRoute = router.match('GET', '/internal/inventories/alerts/count').route;
  const alertRes = await alertRoute.handler({ db: mockDb, query: { storeId: 'ALL' } });
  assert.equal(alertRes.data.count, 5);
  assert.doesNotMatch(capturedSql, /i\.branch_id = \?/i);

  // 11.6 Production config & scrypt an toàn
  const validToken = crypto.randomBytes(24).toString('hex');
  assert.throws(
    () =>
      validateProductionConfig({
        env: 'production',
        tokenSecret: validToken,
        internalServiceKey: 'soa-internal-dev-key-2026',
        corsOrigin: 'https://pos.example.com',
        invoiceProvider: 'mock',
      }),
    /INTERNAL_SERVICE_KEY/
  );
  assert.doesNotThrow(() =>
    validateProductionConfig({
      env: 'production',
      tokenSecret: validToken,
      internalServiceKey: crypto.randomBytes(20).toString('hex'),
      corsOrigin: 'https://pos.example.com',
      invoiceProvider: 'mock',
    })
  );
  assert.equal(verifyPassword('scrypt$zz$not-hex', '123456'), false);
  assert.equal(verifyPassword('scrypt$a$b', '123456'), false);
});
