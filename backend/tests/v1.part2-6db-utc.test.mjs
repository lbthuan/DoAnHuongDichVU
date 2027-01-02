import assert from 'node:assert/strict';
import test from 'node:test';
import { MICROSERVICE_DATABASES } from '../sqlserver/microservices-schema.mjs';
import { authenticate, hasPermission, signToken } from '../src/middleware/auth.mjs';
import { setInternalTransport } from '../src/v1/httpClient.mjs';
import {
  listInventoryAlerts,
  registerInventoryV1Routes,
} from '../src/v1/inventory.v1.routes.mjs';
import { notifyBranchMembers } from '../src/repositories/notifications.repository.mjs';
import { createRouter } from '../src/http/router.mjs';

const EXPECTED_DB_TABLES = {
  StoreIdentityDB: [
    'branches',
    'staff',
    'staff_branch_assignments',
    'staff_permissions',
    'accounts',
    'user_sessions',
    'notifications',
  ],
  StoreCatalogDB: ['categories', 'products'],
  StoreInventoryDB: [
    'inventory',
    'inventory_lots',
    'stock_transfers',
    'stock_transfer_items',
    'stock_transfer_shortage_lines',
    'stock_audits',
    'stock_audit_items',
    'purchase_drafts',
    'expired_disposals',
    'expired_disposal_evidence',
    'expired_disposal_drafts',
    'idempotency_keys',
  ],
  StoreOrderDB: ['orders', 'order_items', 'idempotency_keys'],
  StoreLoyaltyDB: [
    'loyalty_config',
    'loyalty_customers',
    'loyalty_promotions',
    'loyalty_vouchers',
    'loyalty_point_transactions',
    'idempotency_keys',
  ],
  StoreIntegrationDB: ['invoice_sync_logs', 'idempotency_keys'],
};

test('6 DB schema: đủ 6 DB, đúng bảng, 0 FK xuyên service và chỉ dùng SYSUTCDATETIME()', () => {
  assert.equal(MICROSERVICE_DATABASES.length, 6);
  const actualNames = MICROSERVICE_DATABASES.map((d) => d.name).sort();
  assert.deepEqual(actualNames, Object.keys(EXPECTED_DB_TABLES).sort());

  for (const spec of MICROSERVICE_DATABASES) {
    assert.deepEqual(
      [...spec.tables].sort(),
      [...EXPECTED_DB_TABLES[spec.name]].sort(),
      `Danh sách bảng không khớp cho ${spec.name}`
    );

    // Mọi FOREIGN KEY REFERENCES dbo.<table> phải trỏ tới bảng cùng database.
    const tableSet = new Set(spec.tables);
    const fkTargets = [...spec.schemaSql.matchAll(/REFERENCES\s+dbo\.([a-z0-9_]+)/gi)].map(
      (m) => m[1].toLowerCase()
    );
    for (const target of fkTargets) {
      assert.ok(
        tableSet.has(target),
        `Phát hiện FK xuyên service trong ${spec.name} trỏ tới bảng "${target}"`
      );
    }

    // Chuẩn UTC: không còn SYSDATETIME() hay GETDATE().
    assert.doesNotMatch(spec.schemaSql, /\bSYSDATETIME\s*\(/i);
    assert.doesNotMatch(spec.schemaSql, /\bGETDATE\s*\(/i);
    assert.doesNotMatch(spec.seedSql, /\bSYSDATETIME\s*\(/i);
    assert.doesNotMatch(spec.seedSql, /\bGETDATE\s*\(/i);
  }
});

test('6 DB auth: authenticate trên StoreOrderDB ủy quyền sang GET /internal/auth/verify và hasPermission dùng cache', async () => {
  const token = signToken('st2', { role: 'CASHIER', storeId: 'b1' });
  const orderDb = {
    databaseName: 'StoreOrderDB',
    async get(sql) {
      throw new Error(`StoreOrderDB không được query trực tiếp bảng Identity: ${sql}`);
    },
  };

  let calls = 0;
  setInternalTransport(async ({ service, method, path, headers }) => {
    calls += 1;
    assert.equal(service, 'identity');
    assert.equal(method, 'GET');
    assert.equal(path, '/internal/auth/verify');
    assert.equal(headers.Authorization, `Bearer ${token}`);
    return {
      id: 'st2',
      name: 'Trần Hoàng Nam',
      email: 'hoangnam@cuahang.vn',
      role: 'STAFF',
      staffRole: 'Nhân viên',
      branchId: 'b1',
      branchIds: ['b1'],
      staffId: 'st2',
      permissions: { orders: true, pricing: false },
    };
  });

  try {
    const auth = await authenticate(orderDb, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(calls, 1);
    assert.equal(auth.id, 'st2');
    assert.equal(await hasPermission(orderDb, auth, 'orders'), true);
    assert.equal(await hasPermission(orderDb, auth, 'pricing'), false);
  } finally {
    setInternalTransport(null);
  }
});

test('6 DB inventory alerts: StoreInventoryDB không JOIN products/branches, ghép qua HTTP nội bộ', async () => {
  const invDb = {
    databaseName: 'StoreInventoryDB',
    async all(sql) {
      assert.doesNotMatch(sql, /\bproducts\b/i);
      assert.doesNotMatch(sql, /\bbranches\b/i);
      return [
        { id: 'i1', branch_id: 'b1', sku: 'SP-001', quantity: 3, updated_at: '2027-01-01T00:00:00Z' },
        { id: 'i2', branch_id: 'b1', sku: 'SP-002', quantity: 50, updated_at: '2027-01-01T00:00:00Z' },
      ];
    },
  };

  setInternalTransport(async ({ service, method, path }) => {
    if (service === 'catalog' && method === 'GET' && path === '/internal/products') {
      return [
        { sku: 'SP-001', name: 'Nước suối', category: 'Đồ uống', unit: 'chai', price: 8000, minThreshold: 10 },
        { sku: 'SP-002', name: 'Coca-Cola', category: 'Đồ uống', unit: 'lon', price: 12000, minThreshold: 10 },
      ];
    }
    if (service === 'identity' && method === 'GET' && path === '/internal/stores') {
      return [{ storeId: 'b1', name: 'Chi nhánh Quận 1', address: 'Q1', isMainBranch: true }];
    }
    throw new Error(`Unexpected call: ${service} ${method} ${path}`);
  });

  try {
    const alerts = await listInventoryAlerts(invDb, { role: 'ADMIN', staffId: null }, { storeId: 'b1' });
    assert.equal(alerts.meta.total, 1);
    assert.equal(alerts.data[0].sku, 'SP-001');
    assert.equal(alerts.data[0].storeName, 'Chi nhánh Quận 1');
    assert.equal(alerts.data[0].shortageQuantity, 7);

    const router = createRouter();
    registerInventoryV1Routes(router);
    const matched = router.match('GET', '/internal/inventories/alerts/count');
    const countRes = await matched.route.handler({ db: invDb, query: { storeId: 'b1' } });
    assert.deepEqual(countRes.data, { count: 1 });
  } finally {
    setInternalTransport(null);
  }
});

test('6 DB notifications: notifyBranchMembers trên StoreOrderDB gửi qua POST /internal/notifications/dispatch', async () => {
  const orderDb = {
    databaseName: 'StoreOrderDB',
    async all(sql) {
      throw new Error(`StoreOrderDB không được query trực tiếp bảng notifications/accounts: ${sql}`);
    },
  };

  let captured = null;
  setInternalTransport(async ({ service, method, path, body }) => {
    captured = { service, method, path, body };
    return { count: 3 };
  });

  try {
    const count = await notifyBranchMembers(orderDb, ['b1'], {
      type: 'ORDER',
      title: 'Đơn hàng mới',
      message: 'Test',
      entityId: 'o-1',
      eventKey: 'ORDER_COMPLETED',
    });
    assert.equal(count, 3);
    assert.equal(captured.service, 'identity');
    assert.equal(captured.method, 'POST');
    assert.equal(captured.path, '/internal/notifications/dispatch');
    assert.equal(captured.body.mode, 'branchMembers');
    assert.deepEqual(captured.body.branchIds, ['b1']);
  } finally {
    setInternalTransport(null);
  }
});

