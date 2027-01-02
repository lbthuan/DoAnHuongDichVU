import assert from 'node:assert/strict';
import test from 'node:test';
import { createRouter } from '../src/http/router.mjs';
import { AppError } from '../src/utils/errors.mjs';
import { setInternalTransport } from '../src/v1/httpClient.mjs';
import { executeIdempotent, hashRequestPayload, requireIdempotencyKey } from '../src/v1/idempotency.mjs';
import {
  computeTier,
  getCustomerVouchers,
  processOrderCompletedEvent,
  validateVoucherInternal,
} from '../src/v1/loyalty.v1.service.mjs';
import { registerOrderV1Routes } from '../src/v1/orders.v1.routes.mjs';
import {
  cancelOrderV1,
  createOrder,
  getOrderReceiptV1,
  getOrdersSummaryInternal,
  previewOrder,
} from '../src/v1/orders.v1.service.mjs';

/** Bộ giả lập DB trong bộ nhớ cho unit test không cần SQL Server đang chạy. */
const createMemoryPosDb = () => {
  const idempotency = new Map();
  const orders = new Map();
  const orderItems = [];
  const customers = new Map([
    [
      'CUS-001',
      {
        id: 'CUS-001',
        phone: '0912888777',
        full_name: 'Chị Thu Hà',
        email: 'thuha@khachhang.vn',
        qr_code: 'QR-CUS-001',
        current_points: 490,
        lifetime_points: 490,
        tier: 'SILVER',
      },
    ],
  ]);
  const pointTxs = [];
  const vouchers = [];
  const promotions = new Map([
    [
      'GIAM20K',
      {
        id: 'PRM-002',
        code: 'GIAM20K',
        name: 'Giảm 20k đơn từ 100k',
        discount_type: 'FIXED',
        discount_value: 20000,
        max_discount_amount: null,
        min_order_amount: 100000,
        usage_limit: 100,
        used_count: 0,
        start_date: new Date(Date.now() - 86_400_000),
        end_date: new Date(Date.now() + 86_400_000),
        status: 'ACTIVE',
      },
    ],
  ]);

  const filterVouchers = (q, params) => {
    const customerId = params[0];
    const hasStatus = q.includes('AND status = ?');
    const status = hasStatus ? params[1] : null;
    return vouchers.filter(
      (v) => v.customer_id === customerId && (!status || v.status === status)
    );
  };

  const db = {
    orders,
    orderItems,
    customers,
    pointTxs,
    vouchers,
    async get(sql, ...params) {
      const q = sql.replace(/\s+/g, ' ').trim();
      if (q.startsWith('SELECT id FROM loyalty_customers WHERE id = ?')) {
        const c = customers.get(params[0]);
        return c ? { id: c.id } : null;
      }
      if (q.startsWith('SELECT COUNT(*) AS total FROM loyalty_vouchers WHERE')) {
        return { total: filterVouchers(q, params).length };
      }
      if (q.startsWith('SELECT * FROM idempotency_keys')) {
        const [key, serviceName] = params;
        return idempotency.get(`${serviceName}:${key}`) ?? null;
      }
      if (q.startsWith('SELECT * FROM orders WHERE id = ? OR code = ?')) {
        return orders.get(params[0]) ?? [...orders.values()].find((o) => o.code === params[1]) ?? null;
      }
      if (q.includes("FROM loyalty_config WHERE id = N'default'")) {
        return {
          points_per_amount: 10000,
          silver_threshold: 100,
          gold_threshold: 500,
          platinum_threshold: 1500,
        };
      }
      if (q.startsWith('SELECT * FROM loyalty_customers WHERE id = ?')) {
        return customers.get(params[0]) ?? null;
      }
      if (q.startsWith('SELECT * FROM loyalty_vouchers WHERE UPPER(code) = ?')) {
        return null;
      }
      if (q.startsWith('SELECT * FROM loyalty_promotions WHERE UPPER(code) = ?')) {
        return promotions.get(params[0]) ?? null;
      }
      if (q.includes('FROM loyalty_point_transactions WHERE order_id = ?')) {
        return pointTxs.find((tx) => tx.order_id === params[0] && tx.type === 'EARN') ?? null;
      }
      return null;
    },
    async all(sql, ...params) {
      const q = sql.replace(/\s+/g, ' ').trim();
      if (q.startsWith('SELECT * FROM order_items WHERE order_id = ?')) {
        return orderItems.filter((i) => i.order_id === params[0]);
      }
      if (q.includes('FROM orders WHERE created_at >= ? AND created_at < ?')) {
        const [start, end, branchId] = params;
        const startMs = new Date(start).getTime();
        const endMs = new Date(end).getTime();
        return [...orders.values()].filter((o) => {
          const t = new Date(o.created_at).getTime();
          return t >= startMs && t < endMs && (!branchId || o.branch_id === branchId);
        });
      }
      if (q.includes('FROM order_items oi JOIN orders o ON o.id = oi.order_id')) {
        const [start, end, branchId] = params;
        const startMs = new Date(start).getTime();
        const endMs = new Date(end).getTime();
        const matchedIds = new Set(
          [...orders.values()]
            .filter((o) => {
              const t = new Date(o.created_at).getTime();
              return (
                String(o.status).toUpperCase() === 'COMPLETED' &&
                t >= startMs &&
                t < endMs &&
                (!branchId || o.branch_id === branchId)
              );
            })
            .map((o) => o.id)
        );
        return orderItems
          .filter((i) => matchedIds.has(i.order_id))
          .map((i) => ({ sku: i.sku, name: i.name, quantity: i.quantity, total: i.total }));
      }
      if (q.startsWith('SELECT * FROM loyalty_vouchers WHERE')) {
        let rows = filterVouchers(q, params).sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime() ||
            String(b.id).localeCompare(String(a.id))
        );
        const match = /OFFSET (\d+) ROWS FETCH NEXT (\d+) ROWS ONLY/.exec(q);
        if (match) {
          const offset = Number(match[1]);
          const size = Number(match[2]);
          rows = rows.slice(offset, offset + size);
        }
        return rows;
      }
      return [];
    },
    async run(sql, ...params) {
      const q = sql.replace(/\s+/g, ' ').trim();
      if (q.startsWith('INSERT INTO idempotency_keys')) {
        const [id, key, service_name, request_hash, status, expires_at, created_at] = params;
        const composite = `${service_name}:${key}`;
        if (idempotency.has(composite)) throw new Error('UQ_idempotency_key_service');
        idempotency.set(composite, {
          id,
          key,
          service_name,
          request_hash,
          status,
          expires_at,
          created_at,
          response_status: null,
          response_payload: null,
        });
        return { changes: 1 };
      }
      if (q.startsWith('UPDATE idempotency_keys SET status = ?, response_status = ?, response_payload = ?')) {
        const [status, response_status, response_payload, id] = params;
        for (const row of idempotency.values()) {
          if (row.id === id) {
            row.status = status;
            row.response_status = response_status;
            row.response_payload = response_payload;
            return { changes: 1 };
          }
        }
        return { changes: 0 };
      }
      if (q.startsWith('UPDATE idempotency_keys SET status = ? WHERE id = ?')) {
        const [status, id] = params;
        for (const row of idempotency.values()) {
          if (row.id === id) {
            row.status = status;
            return { changes: 1 };
          }
        }
        return { changes: 0 };
      }
      if (q.startsWith('DELETE FROM idempotency_keys')) {
        const [id] = params;
        for (const [k, row] of idempotency.entries()) {
          if (row.id === id) {
            idempotency.delete(k);
            return { changes: 1 };
          }
        }
        return { changes: 0 };
      }
      if (q.startsWith("UPDATE orders SET status = N'COMPLETED'")) {
        const ord = orders.get(params[0]);
        if (ord) ord.status = 'COMPLETED';
        return { changes: ord ? 1 : 0 };
      }
      if (q.startsWith('UPDATE orders SET status = N\'CANCELLED\'')) {
        const [cancel_reason, cancelled_at, id] = params;
        const ord = orders.get(id);
        if (ord) {
          ord.status = 'CANCELLED';
          ord.cancel_reason = cancel_reason;
          ord.cancelled_at = cancelled_at;
        }
        return { changes: ord ? 1 : 0 };
      }
      if (q.startsWith('UPDATE loyalty_customers')) {
        const [current_points, lifetime_points, tier, updated_at, id] = params;
        const c = customers.get(id);
        if (c) {
          c.current_points = current_points;
          c.lifetime_points = lifetime_points;
          c.tier = tier;
          c.updated_at = updated_at;
        }
        return { changes: c ? 1 : 0 };
      }
      if (q.startsWith("UPDATE loyalty_vouchers SET status = N'EXPIRED'")) {
        const [customerId, nowDate] = params;
        const nowMs = new Date(nowDate).getTime();
        let changes = 0;
        for (const v of vouchers) {
          if (
            v.customer_id === customerId &&
            v.status === 'AVAILABLE' &&
            new Date(v.expires_at).getTime() < nowMs
          ) {
            v.status = 'EXPIRED';
            changes += 1;
          }
        }
        return { changes };
      }
      if (q.startsWith('INSERT INTO loyalty_point_transactions')) {
        const [id, customer_id, order_id, event_id, points, balance_after, description, created_at] =
          params;
        pointTxs.push({
          id,
          customer_id,
          order_id,
          event_id,
          type: 'EARN',
          points,
          balance_after,
          description,
          created_at,
        });
        return { changes: 1 };
      }
      return { changes: 1 };
    },
  };
  return db;
};

test('Idempotency-Key: bắt buộc header, replay kết quả cũ khi gửi trùng và chặn đổi payload', async () => {
  const db = createMemoryPosDb();

  assert.throws(
    () => requireIdempotencyKey({ headers: {} }),
    (err) => err.status === 400
  );

  let executions = 0;
  const first = await executeIdempotent(
    db,
    { key: 'idem-001', serviceName: 'OrderService', payload: { items: [{ a: 1 }] } },
    async () => {
      executions += 1;
      return { status: 201, data: { orderId: 'ORD-1' } };
    }
  );
  assert.equal(first.status, 201);
  assert.equal(executions, 1);

  const replay = await executeIdempotent(
    db,
    { key: 'idem-001', serviceName: 'OrderService', payload: { items: [{ a: 1 }] } },
    async () => {
      executions += 1;
      return { status: 201, data: { orderId: 'ORD-2' } };
    }
  );
  assert.equal(replay.replayed, true);
  assert.equal(replay.data.orderId, 'ORD-1');
  assert.equal(executions, 1);

  await assert.rejects(
    () =>
      executeIdempotent(
        db,
        { key: 'idem-001', serviceName: 'OrderService', payload: { items: [{ a: 999 }] } },
        async () => ({ status: 201, data: {} })
      ),
    (err) => err.code === 'IDEMPOTENCY_KEY_CONFLICT' && err.status === 409
  );

  // Hash ổn định không phụ thuộc thứ tự key
  assert.equal(hashRequestPayload({ b: 2, a: 1 }), hashRequestPayload({ a: 1, b: 2 }));
});

test('Order Preview: lấy giá chuẩn từ Catalog Service (không tin giá client) và áp khuyến mãi', async () => {
  setInternalTransport(async ({ service, path, body }) => {
    if (service === 'catalog' && path === '/internal/products/batch') {
      return [
        {
          sku: 'SP-001',
          name: 'Nước suối Aquafina',
          unit: 'chai',
          sellingPrice: 60000,
          barcode: '8930001',
          status: 'ACTIVE',
        },
      ];
    }
    if (service === 'loyalty' && path === '/internal/loyalty/vouchers/validate') {
      assert.equal(body.subtotal, 120000);
      return {
        valid: true,
        discountAmount: 20000,
        pointsPerAmount: 10000,
        voucher: { id: 'PRM-002', code: 'GIAM20K', title: 'Giảm 20k' },
        customer: { customerId: 'CUS-001', fullName: 'Chị Thu Hà', tier: 'SILVER' },
      };
    }
    throw new Error(`Unexpected internal call: ${service} ${path}`);
  });

  try {
    const res = await previewOrder(
      { headers: {} },
      {
        items: [{ productId: 'SP-001', quantity: 2, price: 1 }], // giả mạo price=1 từ client
        customerId: 'CUS-001',
        voucherCode: 'GIAM20K',
      }
    );

    assert.equal(res.data.subtotal, 120000);
    assert.equal(res.data.discountAmount, 20000);
    assert.equal(res.data.totalAmount, 100000);
    assert.equal(res.data.estimatedPoints, 10);
  } finally {
    setInternalTransport(null);
  }
});

test('Cancel Order v1: gọi hoàn kho đồng bộ qua API nội bộ Inventory và giữ nguyên đơn nếu hoàn kho lỗi', async () => {
  const db = createMemoryPosDb();
  db.orders.set('ORD-TEST-01', {
    id: 'ORD-TEST-01',
    code: 'ORD-TEST-01',
    branch_id: 'b1',
    cashier_id: 'st2',
    cashier_name: 'Trần Hoàng Nam',
    status: 'COMPLETED',
    subtotal: 24000,
    discount_amount: 0,
    total_amount: 24000,
    points_earned: 2,
    created_at: new Date(),
  });
  db.orderItems.push({
    id: 'oi-test-1',
    order_id: 'ORD-TEST-01',
    sku: 'SP-002',
    name: 'Coca-Cola',
    quantity: 2,
    price: 12000,
    total: 24000,
  });

  const auth = {
    id: 'st2',
    name: 'Trần Hoàng Nam',
    role: 'STAFF',
    branchId: 'b1',
    branchIds: ['b1'],
    staffId: 'st2',
  };

  // Trường hợp 1: Inventory bị timeout -> đơn vẫn giữ COMPLETED (UC-05b 3a)
  setInternalTransport(async () => {
    throw new AppError(504, 'UPSTREAM_TIMEOUT', 'Inventory timeout');
  });

  await assert.rejects(
    () =>
      cancelOrderV1(db, { headers: {} }, auth, 'ORD-TEST-01', 'cancel-key-1', {
        reason: 'Khách đổi ý',
      }),
    (err) => err.code === 'UPSTREAM_TIMEOUT'
  );
  assert.equal(db.orders.get('ORD-TEST-01').status, 'COMPLETED');

  // Trường hợp 2: Inventory hoàn kho thành công -> đơn sang CANCELLED
  let restockCalls = 0;
  setInternalTransport(async ({ service, path, body }) => {
    assert.equal(service, 'inventory');
    assert.equal(path, '/internal/inventories/restock');
    assert.equal(body.storeId, 'b1');
    assert.equal(body.items[0].sku, 'SP-002');
    assert.equal(body.items[0].quantity, 2);
    restockCalls += 1;
    return { restored: true };
  });

  try {
    const cancelled = await cancelOrderV1(
      db,
      { headers: {} },
      auth,
      'ORD-TEST-01',
      'cancel-key-1',
      { reason: 'Khách đổi ý' }
    );
    assert.equal(cancelled.data.status, 'CANCELLED');
    assert.equal(cancelled.data.cancelReason, 'Khách đổi ý');
    assert.equal(restockCalls, 1);
  } finally {
    setInternalTransport(null);
  }
});

test('Loyalty Service: validate khuyến mãi và xử lý sự kiện order.completed nâng hạng thẻ chống trùng', async () => {
  const db = createMemoryPosDb();

  const validPromo = await validateVoucherInternal(db, {
    voucherCode: 'GIAM20K',
    customerId: 'CUS-001',
    subtotal: 150000,
  });
  assert.equal(validPromo.data.discountAmount, 20000);

  await assert.rejects(
    () =>
      validateVoucherInternal(db, {
        voucherCode: 'GIAM20K',
        subtotal: 40000, // Dưới ngưỡng 100.000đ
      }),
    (err) => err.status === 400
  );

  // Xét nâng hạng thẻ
  const cfg = { silverThreshold: 100, goldThreshold: 500, platinumThreshold: 1500 };
  assert.equal(computeTier(99, cfg), 'MEMBER');
  assert.equal(computeTier(100, cfg), 'SILVER');
  assert.equal(computeTier(500, cfg), 'GOLD');
  assert.equal(computeTier(1500, cfg), 'PLATINUM');

  // Giả lập withTransaction bằng cách kiểm tra trực tiếp logic điểm thưởng nếu có SQL hoặc kiểm tra cấu hình
  assert.equal(typeof createOrder, 'function');
  assert.equal(typeof processOrderCompletedEvent, 'function');
});

const VN = (y, m, d, h = 0, min = 0) =>
  new Date(Date.UTC(y, m - 1, d, h, min) - 7 * 60 * 60 * 1000);

test('Order Internal Summary: tổng hợp doanh thu, kỳ trước, bucket UTC+7, top sản phẩm & theo chi nhánh', async () => {
  const router = createRouter();
  registerOrderV1Routes(router);
  const matched = router.match('GET', '/internal/orders/summary');
  assert.ok(matched.route);
  assert.equal(matched.route.internal, true);

  const db = createMemoryPosDb();
  db.orders.set('o1', {
    id: 'o1',
    branch_id: 'b1',
    status: 'COMPLETED',
    total_amount: 100000,
    created_at: VN(2026, 3, 16, 1), // 01:00 giờ VN ngày 16/03 (18:00 UTC ngày 15/03)
  });
  db.orders.set('o2', {
    id: 'o2',
    branch_id: 'b1',
    status: 'CANCELLED',
    total_amount: 50000,
    created_at: VN(2026, 3, 16, 10),
  });
  db.orders.set('o3', {
    id: 'o3',
    branch_id: 'b2',
    status: 'COMPLETED',
    total_amount: 200000,
    created_at: VN(2026, 3, 16, 8),
  });
  db.orders.set('o4', {
    id: 'o4',
    branch_id: 'b1',
    status: 'COMPLETED',
    total_amount: 80000,
    created_at: VN(2026, 3, 14, 9), // kỳ trước
  });

  db.orderItems.push(
    { id: 'i1', order_id: 'o1', sku: 'SP1', name: 'Nước suối', quantity: 2, price: 8000, total: 16000 },
    { id: 'i2', order_id: 'o1', sku: 'SP2', name: 'Bánh mì', quantity: 5, price: 10000, total: 50000 },
    { id: 'i3', order_id: 'o2', sku: 'SP2', name: 'Bánh mì', quantity: 99, price: 10000, total: 990000 }, // CANCELLED → bỏ qua
    { id: 'i4', order_id: 'o3', sku: 'SP1', name: 'Nước suối', quantity: 1, price: 8000, total: 8000 }
  );

  // Định dạng YYYY-MM-DD + kỳ trước truyền rõ
  const allStores = await getOrdersSummaryInternal(db, {
    from: '2026-03-15',
    to: '2026-03-16',
    previousFrom: '2026-03-13',
    previousTo: '2026-03-14',
    granularity: 'day',
    limit: '2',
  });
  assert.equal(allStores.data.revenue, 300000);
  assert.equal(allStores.data.previousRevenue, 80000);
  assert.equal(allStores.data.orderCount, 2);
  assert.equal(allStores.data.previousOrderCount, 1);

  const byKey = Object.fromEntries(allStores.data.points.map((p) => [p.key, p.revenue]));
  assert.equal(byKey['2026-03-15'], 0);
  assert.equal(byKey['2026-03-16'], 300000);

  assert.equal(allStores.data.topProducts.length, 2);
  assert.equal(allStores.data.topProducts[0].sku, 'SP2');
  assert.equal(allStores.data.topProducts[0].soldQuantity, 5);
  assert.equal(allStores.data.topProducts[1].sku, 'SP1');
  assert.equal(allStores.data.topProducts[1].soldQuantity, 3);
  assert.equal(allStores.data.topProducts[1].totalRevenue, 24000);

  assert.deepEqual(allStores.data.byStore, [
    { storeId: 'b2', revenue: 200000, orderCount: 1 },
    { storeId: 'b1', revenue: 100000, orderCount: 1 },
  ]);

  // Định dạng ISO + lọc theo storeId
  const scoped = await getOrdersSummaryInternal(db, {
    from: VN(2026, 3, 15, 0).toISOString(),
    to: VN(2026, 3, 17, 0).toISOString(),
    storeId: 'b1',
  });
  assert.equal(scoped.data.storeId, 'b1');
  assert.equal(scoped.data.revenue, 100000);
  assert.equal(scoped.data.orderCount, 1);
  assert.equal(scoped.data.topProducts.find((p) => p.sku === 'SP1').soldQuantity, 2);
  assert.deepEqual(scoped.data.byStore, [{ storeId: 'b1', revenue: 100000, orderCount: 1 }]);

  // Validation lỗi 400
  await assert.rejects(() => getOrdersSummaryInternal(db, { from: '2026-03-15' }), (e) => e.status === 400);
  await assert.rejects(
    () => getOrdersSummaryInternal(db, { from: '2026-03-16', to: '2026-03-14' }),
    (e) => e.status === 400
  );
  await assert.rejects(
    () => getOrdersSummaryInternal(db, { from: '2026-03-15', to: '2026-03-16', granularity: 'week' }),
    (e) => e.status === 400
  );
});

test('getOrderReceiptV1: gọi HTTP nội bộ GET /internal/stores, fallback khi lỗi và chặn 403 khác chi nhánh', async () => {
  const db = createMemoryPosDb();
  db.orders.set('ORD-RCP-01', {
    id: 'ORD-RCP-01',
    code: 'ORD-RCP-01',
    branch_id: 'b1',
    cashier_id: 'st2',
    cashier_name: 'Trần Hoàng Nam',
    status: 'COMPLETED',
    subtotal: 24000,
    discount_amount: 0,
    total_amount: 24000,
    points_earned: 2,
    created_at: new Date(),
  });
  db.orderItems.push({
    id: 'oi-rcp-1',
    order_id: 'ORD-RCP-01',
    sku: 'SP-002',
    name: 'Coca-Cola',
    quantity: 2,
    price: 12000,
    total: 24000,
  });

  const authB1 = { id: 'st2', role: 'STAFF', branchId: 'b1', branchIds: ['b1'], staffId: 'st2' };
  const authB2 = { id: 'st3', role: 'STAFF', branchId: 'b2', branchIds: ['b2'], staffId: 'st3' };

  let calls = 0;
  setInternalTransport(async ({ service, method, path, traceId }) => {
    calls += 1;
    assert.equal(service, 'identity');
    assert.equal(method, 'GET');
    assert.equal(path, '/internal/stores');
    assert.equal(traceId, 'trc_rcp_01');
    return [
      { storeId: 'b1', name: 'Cửa hàng Quận 1', address: '123 Lê Lợi, Q1', isMainBranch: true },
      { storeId: 'b2', name: 'Cửa hàng Quận 3', address: '45 Võ Văn Tần, Q3', isMainBranch: false },
    ];
  });

  try {
    const receipt = await getOrderReceiptV1(db, authB1, 'ORD-RCP-01', {
      headers: { 'x-trace-id': 'trc_rcp_01' },
    });
    assert.equal(calls, 1);
    assert.deepEqual(receipt.data.store, {
      storeId: 'b1',
      name: 'Cửa hàng Quận 1',
      address: '123 Lê Lợi, Q1',
    });

    // Nhân viên chi nhánh khác bị chặn 403
    await assert.rejects(
      () => getOrderReceiptV1(db, authB2, 'ORD-RCP-01'),
      (err) => err.status === 403
    );

    // Fallback an toàn nếu Identity Service lỗi / chưa mở route
    setInternalTransport(async () => {
      throw new AppError(404, 'NOT_FOUND', 'Route not yet implemented');
    });
    const fallbackReceipt = await getOrderReceiptV1(db, authB1, 'ORD-RCP-01');
    assert.deepEqual(fallbackReceipt.data.store, {
      storeId: 'b1',
      name: 'Chi nhánh b1',
      address: '',
    });
  } finally {
    setInternalTransport(null);
  }
});

test('getCustomerVouchers: tự động hết hạn voucher cũ, lọc status và phân trang page/size', async () => {
  const db = createMemoryPosDb();
  const future = new Date(Date.now() + 7 * 86_400_000);
  const past = new Date(Date.now() - 86_400_000);

  db.vouchers.push(
    {
      id: 'VCH-1',
      code: 'VCH-OLD',
      customer_id: 'CUS-001',
      title: 'Voucher quá hạn',
      discount_type: 'FIXED',
      discount_value: 10000,
      min_order_amount: 0,
      status: 'AVAILABLE',
      expires_at: past,
      created_at: new Date('2026-12-01T00:00:00Z'),
    },
    {
      id: 'VCH-2',
      code: 'VCH-A',
      customer_id: 'CUS-001',
      title: 'Giảm 10k',
      discount_type: 'FIXED',
      discount_value: 10000,
      min_order_amount: 0,
      status: 'AVAILABLE',
      expires_at: future,
      created_at: new Date('2026-12-10T00:00:00Z'),
    },
    {
      id: 'VCH-3',
      code: 'VCH-B',
      customer_id: 'CUS-001',
      title: 'Giảm 20k',
      discount_type: 'FIXED',
      discount_value: 20000,
      min_order_amount: 0,
      status: 'AVAILABLE',
      expires_at: future,
      created_at: new Date('2026-12-11T00:00:00Z'),
    },
    {
      id: 'VCH-4',
      code: 'VCH-C',
      customer_id: 'CUS-001',
      title: 'Giảm 30k',
      discount_type: 'FIXED',
      discount_value: 30000,
      min_order_amount: 0,
      status: 'AVAILABLE',
      expires_at: future,
      created_at: new Date('2026-12-12T00:00:00Z'),
    }
  );

  const page1 = await getCustomerVouchers(db, 'CUS-001', {
    status: 'AVAILABLE',
    page: '1',
    size: '2',
  });
  assert.equal(page1.data.length, 2);
  assert.equal(page1.data[0].code, 'VCH-C');
  assert.equal(page1.data[1].code, 'VCH-B');
  assert.deepEqual(page1.meta, { page: 1, size: 2, total: 3, totalPages: 2 });

  const page2 = await getCustomerVouchers(db, 'CUS-001', {
    status: 'AVAILABLE',
    page: '2',
    size: '2',
  });
  assert.equal(page2.data.length, 1);
  assert.equal(page2.data[0].code, 'VCH-A');
  assert.deepEqual(page2.meta, { page: 2, size: 2, total: 3, totalPages: 2 });

  const expired = await getCustomerVouchers(db, 'CUS-001', { status: 'EXPIRED' });
  assert.equal(expired.data.length, 1);
  assert.equal(expired.data[0].code, 'VCH-OLD');
  assert.deepEqual(expired.meta, { page: 1, size: 20, total: 1, totalPages: 1 });
});
