import assert from 'node:assert/strict';
import test from 'node:test';
import { createRouter } from '../src/http/router.mjs';
import { AppError } from '../src/utils/errors.mjs';
import { setInternalTransport } from '../src/v1/httpClient.mjs';
import { getOrdersSummaryInternal } from '../src/v1/orders.v1.service.mjs';
import {
  REPORT_CACHE_TTL_MS,
  clearMemoryOnlyCache,
  clearReportCache,
  getDashboardReport,
  getRevenueReport,
  getStoresComparisonReport,
  getTopProductsReport,
  registerReportsV1Routes,
  resolveRange,
  setReportRedisClient,
  withReportCache,
} from '../src/v1/reports.v1.routes.mjs';

const ADMIN = { role: 'ADMIN', staffId: null };
const MANAGER_B1 = {
  role: 'MANAGER',
  staffRole: 'Quản lý',
  staffId: 'st-1',
  branchId: 'B1',
  branchIds: ['B1'],
};

const VN = (y, m, d, h = 0, min = 0) =>
  new Date(Date.UTC(y, m - 1, d, h, min) - 7 * 60 * 60 * 1000);

const makeMockRedis = () => {
  const store = new Map();
  return {
    store,
    gets: 0,
    sets: 0,
    async get(key) {
      this.gets += 1;
      return store.get(key) ?? null;
    },
    async set(key, value) {
      this.sets += 1;
      store.set(key, value);
      return 'OK';
    },
    async keys(pattern) {
      const prefix = pattern.replace(/\*$/, '');
      return [...store.keys()].filter((k) => k.startsWith(prefix));
    },
    async del(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      let removed = 0;
      for (const k of list) {
        if (store.delete(k)) removed += 1;
      }
      return removed;
    },
  };
};

const createOrderMemoryDb = (orders, items) => {
  const inRange = (date, start, end) => {
    const t = new Date(date).getTime();
    return t >= new Date(start).getTime() && t < new Date(end).getTime();
  };

  return {
    async all(sql, ...params) {
      if (sql.includes('FROM orders') && sql.includes('created_at >= ? AND created_at < ?')) {
        const [start, end, branchId] = params;
        return orders.filter(
          (o) => inRange(o.created_at, start, end) && (!branchId || o.branch_id === branchId)
        );
      }
      if (sql.includes('FROM order_items oi') && sql.includes('JOIN orders o')) {
        const [start, end, branchId] = params;
        const matched = new Set(
          orders
            .filter(
              (o) =>
                o.status === 'COMPLETED' &&
                inRange(o.created_at, start, end) &&
                (!branchId || o.branch_id === branchId)
            )
            .map((o) => o.id)
        );
        return items.filter((it) => matched.has(it.order_id));
      }
      throw new Error(`Report test không được query SQL trực tiếp: ${sql}`);
    },
    async get(sql) {
      throw new Error(`Report test không được query SQL trực tiếp: ${sql}`);
    },
  };
};

const createFixture = () => {
  const stores = [
    { storeId: 'B1', name: 'Chi nhánh 1', address: 'A', isMainBranch: false },
    { storeId: 'B2', name: 'Chi nhánh 2', address: 'B', isMainBranch: true },
  ];
  const products = {
    SP1: { sku: 'SP1', name: 'Nước suối Aquafina (Mới)' },
    SP2: { sku: 'SP2', name: 'Bánh mì tươi (Mới)' },
  };
  const orders = [
    { id: 'o1', branch_id: 'B1', status: 'COMPLETED', total_amount: 100000, created_at: VN(2026, 3, 16, 9) },
    { id: 'o2', branch_id: 'B1', status: 'CANCELLED', total_amount: 50000, created_at: VN(2026, 3, 16, 10) },
    { id: 'o3', branch_id: 'B2', status: 'COMPLETED', total_amount: 200000, created_at: VN(2026, 3, 16, 8) },
    { id: 'o4', branch_id: 'B1', status: 'COMPLETED', total_amount: 80000, created_at: VN(2026, 2, 10, 9) },
  ];
  const items = [
    { order_id: 'o1', sku: 'SP1', name: 'Nước suối', quantity: 2, total: 16000 },
    { order_id: 'o1', sku: 'SP2', name: 'Bánh mì', quantity: 5, total: 50000 },
    { order_id: 'o3', sku: 'SP1', name: 'Nước suối', quantity: 1, total: 8000 },
  ];
  const state = {
    alertsByStore: { ALL: 2, B1: 1, B2: 1 },
    staffByStore: { ALL: 2, B1: 1, B2: 1 },
    failInventory: false,
    failCatalog: false,
    orders,
  };

  const orderDb = createOrderMemoryDb(orders, items);

  const installTransport = () => {
    setInternalTransport(async ({ service, method, path, body, timeoutMs }) => {
      assert.equal(timeoutMs, 2000);
      const url = new URL(path, 'http://internal');
      const query = Object.fromEntries(url.searchParams.entries());

      if (service === 'order' && method === 'GET' && url.pathname === '/internal/orders/summary') {
        const res = await getOrdersSummaryInternal(orderDb, query);
        return res.data;
      }
      if (service === 'identity' && method === 'GET' && url.pathname === '/internal/staff/on-duty/count') {
        const key = query.storeId || 'ALL';
        return { count: state.staffByStore[key] ?? 0 };
      }
      if (service === 'inventory' && method === 'GET' && url.pathname === '/internal/inventories/alerts/count') {
        if (state.failInventory) {
          throw new AppError(504, 'UPSTREAM_TIMEOUT', 'Inventory timeout > 2000ms');
        }
        const key = query.storeId || 'ALL';
        return { count: state.alertsByStore[key] ?? 0 };
      }
      if (service === 'identity' && method === 'GET' && url.pathname === '/internal/stores') {
        return stores;
      }
      if (service === 'catalog' && method === 'POST' && url.pathname === '/internal/products/batch') {
        if (state.failCatalog) {
          throw new AppError(502, 'SERVICE_UNAVAILABLE', 'Catalog down');
        }
        return (body?.productIds ?? []).map((id) => products[id]).filter(Boolean);
      }
      throw new Error(`Unexpected internal call: ${service} ${method} ${path}`);
    });
  };

  return { state, installTransport };
};

const noDirectDb = {
  async all(sql) {
    throw new Error(`Report Service không được query SQL trực tiếp: ${sql}`);
  },
  async get(sql) {
    throw new Error(`Report Service không được query SQL trực tiếp: ${sql}`);
  },
};

test('resolveRange: mốc ngày theo giờ Việt Nam (UTC+7)', () => {
  const now = new Date('2026-03-15T18:30:00Z');

  const day = resolveRange({ period: 'DAY' }, now);
  assert.equal(day.fromDate.toISOString(), '2026-03-15T17:00:00.000Z');
  assert.equal(day.toDate.toISOString(), '2026-03-16T17:00:00.000Z');
  assert.equal(day.from, '2026-03-16');
  assert.equal(day.to, '2026-03-16');

  const week = resolveRange({ period: 'WEEK' }, now);
  assert.equal(week.fromDate.toISOString(), '2026-03-15T17:00:00.000Z');
  assert.equal(week.toDate.toISOString(), '2026-03-22T17:00:00.000Z');
  assert.equal(week.previousFromDate.toISOString(), '2026-03-08T17:00:00.000Z');

  const month = resolveRange({ period: 'MONTH' }, now);
  assert.equal(month.fromDate.toISOString(), '2026-02-28T17:00:00.000Z');
  assert.equal(month.toDate.toISOString(), '2026-03-31T17:00:00.000Z');
  assert.equal(month.previousFromDate.toISOString(), '2026-01-31T17:00:00.000Z');
  assert.equal(month.previousToDate.toISOString(), '2026-02-28T17:00:00.000Z');

  const year = resolveRange({ period: 'YEAR' }, now);
  assert.equal(year.fromDate.toISOString(), '2025-12-31T17:00:00.000Z');
  assert.equal(year.toDate.toISOString(), '2026-12-31T17:00:00.000Z');
  assert.equal(year.granularity, 'month');
});

test('resolveRange: khoảng tuỳ chọn from/to và lỗi đầu vào', () => {
  const range = resolveRange({ from: '2026-03-01', to: '2026-03-03' }, new Date());
  assert.equal(range.fromDate.toISOString(), '2026-02-28T17:00:00.000Z');
  assert.equal(range.toDate.toISOString(), '2026-03-03T17:00:00.000Z');
  assert.equal(range.granularity, 'day');
  assert.equal(range.previousFromDate.toISOString(), '2026-02-25T17:00:00.000Z');

  assert.throws(() => resolveRange({ from: '2026-03-05', to: '2026-03-01' }), (err) => err.status === 400);
  assert.throws(() => resolveRange({ from: '2026-02-30', to: '2026-03-01' }), (err) => err.status === 400);
  assert.throws(() => resolveRange({ from: '2026-03-01' }), (err) => err.status === 400);
  assert.throws(() => resolveRange({ period: 'HOUR' }), (err) => err.status === 400);
  assert.throws(
    () => resolveRange({ from: '2024-01-01', to: '2025-06-01' }),
    (err) => err.status === 400
  );
});

test('withReportCache: cache còn hạn, trả cache cũ + stale khi lỗi hoặc quá giờ', async () => {
  setReportRedisClient(null);
  await clearReportCache();
  let calls = 0;
  let clock = 1000;
  const options = { ttlMs: 100, timeoutMs: 50, now: () => clock };

  const first = await withReportCache(
    'k',
    async () => {
      calls += 1;
      return { v: calls };
    },
    options
  );
  assert.deepEqual(first, { value: { v: 1 }, stale: false });

  const second = await withReportCache(
    'k',
    async () => {
      calls += 1;
      return { v: calls };
    },
    options
  );
  assert.deepEqual(second, { value: { v: 1 }, stale: false });
  assert.equal(calls, 1);

  clock += 500;
  const third = await withReportCache(
    'k',
    async () => {
      throw new Error('upstream down');
    },
    options
  );
  assert.deepEqual(third, { value: { v: 1 }, stale: true });

  const fourth = await withReportCache('k', () => new Promise(() => {}), options);
  assert.deepEqual(fourth, { value: { v: 1 }, stale: true });

  await assert.rejects(
    withReportCache('new-key', () => new Promise(() => {}), options),
    (err) => err instanceof AppError && err.status === 503 && err.code === 'REPORT_TIMEOUT'
  );
});

test('dashboard: gọi HTTP nội bộ song song, so sánh kỳ trước và phân quyền Manager', async () => {
  setReportRedisClient(null);
  await clearReportCache();
  const fixture = createFixture();
  fixture.installTransport();

  try {
    const now = new Date('2026-03-16T03:00:00Z');

    const admin = await getDashboardReport(noDirectDb, ADMIN, { period: 'DAY' }, now);
    assert.equal(admin.stale, false);
    assert.equal(admin.data.revenue, 300000);
    assert.equal(admin.data.orderCount, 2);
    assert.equal(admin.data.averageOrderValue, 150000);
    assert.equal(admin.data.lowStockItemCount, 2);
    assert.equal(admin.data.activeStaffCount, 2);
    assert.equal(admin.data.previousRevenue, 0);
    assert.equal(admin.data.revenueChangePercent, 100);

    const manager = await getDashboardReport(noDirectDb, MANAGER_B1, { period: 'DAY' }, now);
    assert.equal(manager.data.revenue, 100000);
    assert.equal(manager.data.orderCount, 1);
    assert.equal(manager.data.range.storeId, 'B1');
    assert.equal(manager.data.lowStockItemCount, 1);
    assert.equal(manager.data.activeStaffCount, 1);

    await assert.rejects(
      getDashboardReport(noDirectDb, MANAGER_B1, { period: 'DAY', storeId: 'B2' }, now),
      (err) => err.status === 403
    );
    await assert.rejects(
      getDashboardReport(noDirectDb, MANAGER_B1, { period: 'DAY', storeId: 'ALL' }, now),
      (err) => err.status === 403
    );

    const month = await getDashboardReport(noDirectDb, MANAGER_B1, { period: 'MONTH' }, now);
    assert.equal(month.data.revenue, 100000);
    assert.equal(month.data.previousRevenue, 80000);
    assert.equal(month.data.revenueChangePercent, 25);

    const cached = await getDashboardReport(noDirectDb, MANAGER_B1, { period: 'MONTH' }, now);
    assert.equal(cached.stale, false);
  } finally {
    setInternalTransport(null);
  }
});

test('dashboard partial stale degradation với Redis: 1 nguồn timeout chỉ lấy cache cũ của nguồn đó, 2 nguồn kia vẫn mới', async () => {
  const mockRedis = makeMockRedis();
  setReportRedisClient(mockRedis);
  await clearReportCache();

  const fixture = createFixture();
  fixture.installTransport();

  try {
    const t1 = new Date('2026-03-16T03:00:00Z');
    const first = await getDashboardReport(noDirectDb, ADMIN, { period: 'DAY' }, t1);
    assert.equal(first.stale, false);
    assert.equal(first.data.revenue, 300000);
    assert.equal(first.data.lowStockItemCount, 2);
    assert.equal(first.data.activeStaffCount, 2);
    assert.ok(mockRedis.sets >= 3);

    // Xoá RAM để đảm bảo lần đọc sau thực sự lấy dữ liệu cũ từ Redis.
    clearMemoryOnlyCache();

    // Hết hạn tươi 2 phút: Order có đơn mới, Identity tăng trực ca, nhưng Inventory bị timeout.
    fixture.state.orders.push({
      id: 'o5',
      branch_id: 'B2',
      status: 'COMPLETED',
      total_amount: 50000,
      created_at: VN(2026, 3, 16, 10, 5),
    });
    fixture.state.staffByStore.ALL = 5;
    fixture.state.failInventory = true;

    const t2 = new Date(t1.getTime() + REPORT_CACHE_TTL_MS + 1000);
    const degraded = await getDashboardReport(noDirectDb, ADMIN, { period: 'DAY' }, t2);
    assert.equal(degraded.stale, true);
    assert.equal(degraded.data.revenue, 350000);
    assert.equal(degraded.data.orderCount, 3);
    assert.equal(degraded.data.activeStaffCount, 5);
    assert.equal(degraded.data.lowStockItemCount, 2);

    // Cold cache (chưa từng có dữ liệu) mà Inventory timeout → 503 REPORT_TIMEOUT.
    await clearReportCache();
    await assert.rejects(
      getDashboardReport(noDirectDb, ADMIN, { period: 'DAY' }, t2),
      (err) => err instanceof AppError && err.status === 503 && err.code === 'REPORT_TIMEOUT'
    );
  } finally {
    setInternalTransport(null);
    setReportRedisClient(null);
  }
});

test('Redis lỗi giữa chừng: tự fallback In-Memory Map mà không làm hỏng báo cáo', async () => {
  const brokenRedis = {
    async get() {
      throw new Error('ECONNREFUSED Redis');
    },
    async set() {
      throw new Error('ECONNREFUSED Redis');
    },
  };
  setReportRedisClient(brokenRedis);
  await clearReportCache();

  const fixture = createFixture();
  fixture.installTransport();

  try {
    const now = new Date('2026-03-16T03:00:00Z');
    const first = await getDashboardReport(noDirectDb, ADMIN, { period: 'DAY' }, now);
    assert.equal(first.stale, false);
    assert.equal(first.data.revenue, 300000);

    // Lỗi nguồn sau khi hết hạn vẫn fallback được cache từ In-Memory Map.
    fixture.state.failInventory = true;
    const later = new Date(now.getTime() + REPORT_CACHE_TTL_MS + 1000);
    const degraded = await getDashboardReport(noDirectDb, ADMIN, { period: 'DAY' }, later);
    assert.equal(degraded.stale, true);
    assert.equal(degraded.data.lowStockItemCount, 2);
  } finally {
    setInternalTransport(null);
    setReportRedisClient(null);
  }
});

test('revenue: gọi GET /internal/orders/summary và gom doanh thu theo ngày giờ VN', async () => {
  setReportRedisClient(null);
  await clearReportCache();
  const fixture = createFixture();
  fixture.installTransport();

  try {
    const now = new Date('2026-03-16T03:00:00Z');

    const report = await getRevenueReport(
      noDirectDb,
      ADMIN,
      { from: '2026-03-15', to: '2026-03-16' },
      now
    );
    assert.equal(report.stale, false);
    assert.equal(report.data.range.from, '2026-03-15');
    assert.equal(report.data.range.to, '2026-03-16');
    assert.equal(report.data.points.length, 2);
    assert.equal(report.data.totalRevenue, 300000);
    const byKey = Object.fromEntries(report.data.points.map((p) => [p.key, p.revenue]));
    assert.equal(byKey['2026-03-15'], 0);
    assert.equal(byKey['2026-03-16'], 300000);

    const manager = await getRevenueReport(
      noDirectDb,
      MANAGER_B1,
      { from: '2026-03-15', to: '2026-03-16' },
      now
    );
    assert.equal(manager.data.totalRevenue, 100000);
  } finally {
    setInternalTransport(null);
  }
});

test('top-products: ghép tên mới từ Catalog Service và fallback khi Catalog lỗi', async () => {
  setReportRedisClient(null);
  await clearReportCache();
  const fixture = createFixture();
  fixture.installTransport();

  try {
    const now = new Date('2026-03-16T03:00:00Z');

    const report = await getTopProductsReport(
      noDirectDb,
      ADMIN,
      { from: '2026-03-15', to: '2026-03-16' },
      now
    );
    assert.equal(report.stale, false);
    assert.equal(report.data.items.length, 2);
    assert.equal(report.data.items[0].sku, 'SP2');
    assert.equal(report.data.items[0].name, 'Bánh mì tươi (Mới)');
    assert.equal(report.data.items[0].soldQuantity, 5);
    assert.equal(report.data.items[1].sku, 'SP1');
    assert.equal(report.data.items[1].name, 'Nước suối Aquafina (Mới)');
    assert.equal(report.data.items[1].soldQuantity, 3);
    assert.equal(report.data.items[1].totalRevenue, 24000);

    const limited = await getTopProductsReport(
      noDirectDb,
      ADMIN,
      { from: '2026-03-15', to: '2026-03-16', limit: 1 },
      now
    );
    assert.equal(limited.data.items.length, 1);
    assert.equal(limited.data.limit, 1);

    // Cold cache + Catalog lỗi → fallback tên trên đơn hàng, stale = true.
    await clearReportCache();
    fixture.state.failCatalog = true;
    const degraded = await getTopProductsReport(
      noDirectDb,
      MANAGER_B1,
      { from: '2026-03-15', to: '2026-03-16' },
      now
    );
    assert.equal(degraded.stale, true);
    assert.equal(degraded.data.items.find((i) => i.sku === 'SP1').name, 'Nước suối');
    assert.equal(degraded.data.items.find((i) => i.sku === 'SP1').soldQuantity, 2);
  } finally {
    setInternalTransport(null);
  }
});

test('stores-comparison: gọi song song orders/summary và internal/stores, tính tỷ trọng', async () => {
  setReportRedisClient(null);
  await clearReportCache();
  const fixture = createFixture();
  fixture.installTransport();

  try {
    const now = new Date('2026-03-16T03:00:00Z');
    const report = await getStoresComparisonReport(
      noDirectDb,
      ADMIN,
      { from: '2026-03-01', to: '2026-03-31' },
      now
    );
    assert.equal(report.stale, false);
    assert.equal(report.data.totalRevenue, 300000);
    assert.equal(report.data.stores[0].storeId, 'B2');
    assert.equal(report.data.stores[0].revenue, 200000);
    assert.equal(report.data.stores[0].sharePercent, 66.7);
    assert.equal(report.data.stores[1].storeId, 'B1');
    assert.equal(report.data.stores[1].revenue, 100000);
    assert.equal(report.data.stores[1].sharePercent, 33.3);
  } finally {
    setInternalTransport(null);
  }
});

test('routes: đăng ký đủ 4 route, permission revenue, stores-comparison chỉ ADMIN', () => {
  const router = createRouter();
  registerReportsV1Routes(router);

  const list = router.list();
  assert.ok(list.includes('GET /api/v1/reports/dashboard'));
  assert.ok(list.includes('GET /api/v1/reports/revenue'));
  assert.ok(list.includes('GET /api/v1/reports/top-products'));
  assert.ok(list.includes('GET /api/v1/reports/stores-comparison'));

  const dashboard = router.match('GET', '/api/v1/reports/dashboard');
  assert.equal(dashboard.route.permission, 'revenue');
  assert.equal(dashboard.route.roles, null);

  const comparison = router.match('GET', '/api/v1/reports/stores-comparison');
  assert.equal(comparison.route.permission, 'revenue');
  assert.deepEqual(comparison.route.roles, ['ADMIN']);
});
