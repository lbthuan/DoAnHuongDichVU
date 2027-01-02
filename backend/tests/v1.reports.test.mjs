import assert from 'node:assert/strict';
import test from 'node:test';
import { createRouter } from '../src/http/router.mjs';
import { AppError } from '../src/utils/errors.mjs';
import {
  clearReportCache,
  getDashboardReport,
  getRevenueReport,
  getStoresComparisonReport,
  getTopProductsReport,
  registerReportsV1Routes,
  resolveRange,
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

const makeDb = () => {
  const branches = [
    { id: 'B1', name: 'Chi nhánh 1', address: 'A', is_main_branch: false },
    { id: 'B2', name: 'Chi nhánh 2', address: 'B', is_main_branch: true },
  ];
  const orders = [
    { id: 'o1', branch_id: 'B1', status: 'COMPLETED', total_amount: 100000, created_at: VN(2026, 3, 16, 9) },
    { id: 'o2', branch_id: 'B1', status: 'CANCELLED', total_amount: 50000, created_at: VN(2026, 3, 16, 10) },
    { id: 'o3', branch_id: 'B2', status: 'COMPLETED', total_amount: 200000, created_at: VN(2026, 3, 16, 8) },
    // Đơn cũ tháng trước (chi nhánh 1)
    { id: 'o4', branch_id: 'B1', status: 'COMPLETED', total_amount: 80000, created_at: VN(2026, 2, 10, 9) },
  ];
  const items = [
    { order_id: 'o1', sku: 'SP1', name: 'Nước suối', quantity: 2, total: 16000 },
    { order_id: 'o1', sku: 'SP2', name: 'Bánh mì', quantity: 5, total: 50000 },
    { order_id: 'o3', sku: 'SP1', name: 'Nước suối', quantity: 1, total: 8000 },
  ];
  const inventory = [
    { branch_id: 'B1', sku: 'SP1', quantity: 2 },
    { branch_id: 'B1', sku: 'SP2', quantity: 50 },
    { branch_id: 'B2', sku: 'SP1', quantity: 1 },
  ];
  const thresholds = { SP1: 10, SP2: 5 };
  const staff = [
    { branch_id: 'B1', status: 'ACTIVE', deleted_at: null, last_active_at: new Date() },
    { branch_id: 'B2', status: 'ACTIVE', deleted_at: null, last_active_at: new Date() },
  ];

  const inRange = (date, start, end) => {
    const t = new Date(date).getTime();
    return t >= new Date(start).getTime() && t < new Date(end).getTime();
  };

  return {
    async all(sql, ...params) {
      if (sql.includes('FROM order_items oi') && sql.includes('JOIN orders o')) {
        const [start, end, branchId] = params;
        const matched = orders.filter(
          (o) =>
            o.status === 'COMPLETED' &&
            inRange(o.created_at, start, end) &&
            (!branchId || o.branch_id === branchId)
        );
        const ids = new Set(matched.map((o) => o.id));
        return items.filter((it) => ids.has(it.order_id));
      }
      if (sql.includes('SELECT created_at, status, total_amount FROM orders')) {
        const [start, end, branchId] = params;
        return orders.filter(
          (o) => inRange(o.created_at, start, end) && (!branchId || o.branch_id === branchId)
        );
      }
      if (sql.includes('SELECT created_at, total_amount FROM orders')) {
        const [start, end, branchId] = params;
        return orders.filter(
          (o) =>
            o.status === 'COMPLETED' &&
            inRange(o.created_at, start, end) &&
            (!branchId || o.branch_id === branchId)
        );
      }
      if (sql.includes('SELECT id, name, is_main_branch FROM branches')) {
        return branches;
      }
      if (sql.includes('SELECT branch_id, total_amount FROM orders')) {
        const [start, end] = params;
        return orders.filter(
          (o) => o.status === 'COMPLETED' && inRange(o.created_at, start, end)
        );
      }
      return [];
    },
    async get(sql, ...params) {
      if (sql.includes('FROM inventory i') && sql.includes('JOIN products p')) {
        const [branchId] = params;
        const rows = inventory.filter(
          (row) =>
            row.quantity <= thresholds[row.sku] && (!branchId || row.branch_id === branchId)
        );
        return { total: rows.length };
      }
      if (sql.includes('FROM staff')) {
        const [since, branchId] = params;
        const rows = staff.filter(
          (row) =>
            row.status === 'ACTIVE' &&
            !row.deleted_at &&
            new Date(row.last_active_at).getTime() >= new Date(since).getTime() &&
            (!branchId || row.branch_id === branchId)
        );
        return { total: rows.length };
      }
      if (sql.includes('FROM branches WHERE id = ?')) {
        return branches.find((b) => b.id === params[0]) ?? null;
      }
      return null;
    },
  };
};

test('resolveRange: mốc ngày theo giờ Việt Nam (UTC+7)', () => {
  // 2026-03-16 01:30 giờ VN (Chủ nhật 15/03 18:30 UTC)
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
  clearReportCache();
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

  // Còn hạn → không gọi lại compute.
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

  // Hết hạn + nguồn lỗi → cache cũ, stale = true.
  clock += 500;
  const third = await withReportCache(
    'k',
    async () => {
      throw new Error('db down');
    },
    options
  );
  assert.deepEqual(third, { value: { v: 1 }, stale: true });

  // Hết hạn + quá giờ → cache cũ, stale = true.
  const fourth = await withReportCache(
    'k',
    () => new Promise(() => {}),
    options
  );
  assert.deepEqual(fourth, { value: { v: 1 }, stale: true });

  // Quá giờ, không có cache → 503 REPORT_TIMEOUT.
  await assert.rejects(
    withReportCache('new-key', () => new Promise(() => {}), options),
    (err) => err instanceof AppError && err.status === 503 && err.code === 'REPORT_TIMEOUT'
  );
});

test('dashboard: tính doanh thu theo chi nhánh, so sánh kỳ trước, quyền Manager', async () => {
  clearReportCache();
  const db = makeDb();
  const now = new Date('2026-03-16T03:00:00Z'); // 10:00 giờ VN

  const admin = await getDashboardReport(db, ADMIN, { period: 'DAY' }, now);
  assert.equal(admin.stale, false);
  assert.equal(admin.data.revenue, 100000 + 200000);
  assert.equal(admin.data.orderCount, 2); // bỏ đơn CANCELLED
  assert.equal(admin.data.averageOrderValue, 150000);
  assert.equal(admin.data.lowStockItemCount, 2);
  assert.equal(admin.data.previousRevenue, 0);
  assert.equal(admin.data.revenueChangePercent, 100);

  // Manager chi nhánh B1: chỉ thấy B1; đơn huỷ không tính doanh thu và không tính số đơn.
  const manager = await getDashboardReport(db, MANAGER_B1, { period: 'DAY' }, now);
  assert.equal(manager.data.revenue, 100000);
  assert.equal(manager.data.orderCount, 1);
  assert.equal(manager.data.range.storeId, 'B1');
  assert.equal(manager.data.lowStockItemCount, 1);

  // Manager hỏi chi nhánh khác → 403.
  await assert.rejects(
    getDashboardReport(db, MANAGER_B1, { period: 'DAY', storeId: 'B2' }, now),
    (err) => err.status === 403
  );
  await assert.rejects(
    getDashboardReport(db, MANAGER_B1, { period: 'DAY', storeId: 'ALL' }, now),
    (err) => err.status === 403
  );

  // So sánh tháng 3 với tháng 2 (đơn tháng 2 của B1 = 80.000).
  const month = await getDashboardReport(db, MANAGER_B1, { period: 'MONTH' }, now);
  assert.equal(month.data.revenue, 100000);
  assert.equal(month.data.previousRevenue, 80000);
  assert.equal(month.data.revenueChangePercent, 25);

  // Lần gọi thứ hai dùng cache (stale=false).
  const cached = await getDashboardReport(db, MANAGER_B1, { period: 'MONTH' }, now);
  assert.equal(cached.stale, false);
});

test('dashboard v1: trả thêm profitAmount và profitIsEstimated, không đổi field cũ', async () => {
  clearReportCache();
  const base = makeDb();
  const withProfit = (profitRow) => ({
    async all(...args) {
      return base.all(...args);
    },
    async get(sql, ...params) {
      if (sql.includes('missing_cost_lines')) return profitRow;
      return base.get(sql, ...params);
    },
  });
  const now = new Date('2026-03-16T03:00:00Z');

  const estimated = await getDashboardReport(
    withProfit({ profit_amount: 42000, missing_cost_lines: 0, estimated_cost_lines: 1 }),
    ADMIN,
    { period: 'DAY' },
    now
  );
  assert.equal(estimated.data.profitAmount, 42000);
  assert.equal(estimated.data.profitIsEstimated, true);
  assert.equal(estimated.data.revenue, 300000);
  assert.equal(estimated.data.orderCount, 2);

  clearReportCache();
  const unavailable = await getDashboardReport(
    withProfit({ profit_amount: 0, missing_cost_lines: 1, estimated_cost_lines: 0 }),
    ADMIN,
    { period: 'DAY' },
    now
  );
  assert.equal(unavailable.data.profitAmount, null);
  assert.equal(unavailable.data.profitIsEstimated, false);
});

test('revenue: gom doanh thu theo ngày giờ Việt Nam', async () => {
  clearReportCache();
  const db = makeDb();
  const now = new Date('2026-03-16T03:00:00Z');

  const report = await getRevenueReport(db, ADMIN, { from: '2026-03-15', to: '2026-03-16' }, now);
  const { range, points, totalRevenue } = report.data;
  assert.equal(range.from, '2026-03-15');
  assert.equal(range.to, '2026-03-16');
  assert.equal(granularityOf(points), 2);
  assert.equal(totalRevenue, 100000 + 200000);
  const byKey = Object.fromEntries(points.map((p) => [p.key, p.revenue]));
  assert.equal(byKey['2026-03-15'], 0);
  assert.equal(byKey['2026-03-16'], 300000);

  // Manager chỉ chi nhánh B1: không thấy đơn B2.
  const manager = await getRevenueReport(
    db,
    MANAGER_B1,
    { from: '2026-03-15', to: '2026-03-16' },
    now
  );
  assert.equal(manager.data.totalRevenue, 100000);
});

const granularityOf = (points) => points.length;

test('top-products: sắp xếp theo số lượng, cắt theo limit', async () => {
  clearReportCache();
  const db = makeDb();
  const now = new Date('2026-03-16T03:00:00Z');

  const report = await getTopProductsReport(db, ADMIN, { from: '2026-03-15', to: '2026-03-16' }, now);
  assert.equal(report.data.items.length, 2);
  assert.equal(report.data.items[0].sku, 'SP2');
  assert.equal(report.data.items[0].soldQuantity, 5);
  assert.equal(report.data.items[1].sku, 'SP1');
  assert.equal(report.data.items[1].soldQuantity, 3);
  assert.equal(report.data.items[1].totalRevenue, 16000 + 8000);

  const limited = await getTopProductsReport(
    db,
    ADMIN,
    { from: '2026-03-15', to: '2026-03-16', limit: 1 },
    now
  );
  assert.equal(limited.data.items.length, 1);
  assert.equal(limited.data.limit, 1);

  // Manager B1 chỉ thấy dữ liệu chi nhánh mình.
  const scoped = await getTopProductsReport(
    db,
    MANAGER_B1,
    { from: '2026-03-15', to: '2026-03-16' },
    now
  );
  assert.equal(scoped.data.items.find((i) => i.sku === 'SP1').soldQuantity, 2);
});

test('stores-comparison: chỉ Admin, tính tỷ trọng từng chi nhánh', async () => {
  clearReportCache();
  const db = makeDb();
  const now = new Date('2026-03-16T03:00:00Z');

  const report = await getStoresComparisonReport(
    db,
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
