/**
 * Report Service v1 — Báo cáo & dashboard (M1–M3, QT-01, FR-RP-01..07).
 *
 *   - GET /api/v1/reports/dashboard         (quyền `revenue`; Manager chỉ chi nhánh mình)
 *   - GET /api/v1/reports/revenue           (quyền `revenue`; period day/week/month/year, from, to, storeId)
 *   - GET /api/v1/reports/top-products      (quyền `revenue`; limit=5, from, to, storeId)
 *   - GET /api/v1/reports/stores-comparison (chỉ Admin; from, to)
 *
 * Quyết định (chốt M1): cache kết quả trong bộ nhớ tiến trình (in-memory, TTL 2 phút).
 * Mốc ngày tính theo giờ Việt Nam (UTC+7). Khi tính quá lâu (quá 2000ms) hoặc
 * nguồn dữ liệu lỗi, trả cache cũ kèm `stale: true`; nếu chưa từng có cache thì
 * trả lỗi 503. Service chỉ đọc, không ghi dữ liệu nghiệp vụ (BR-RP-01).
 */
import { config } from '../config.mjs';
import { effectiveRevenueBranchId } from '../middleware/auth.mjs';
import { getProfitMetrics } from '../repositories/dashboard.repository.mjs';
import { AppError, badRequest } from '../utils/errors.mjs';

export const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
export const REPORT_CACHE_TTL_MS = 2 * 60 * 1000;
export const REPORT_TIMEOUT_MS = 2000;
const MAX_RANGE_DAYS = 366;
const MAX_CACHE_ENTRIES = 200;

const DAY_MS = 24 * 60 * 60 * 1000;

const asText = (v) => (typeof v === 'string' ? v.trim() : '');
const pad2 = (n) => String(n).padStart(2, '0');

/* ------------------------------------------------------------------ */
/*  Mốc thời gian theo giờ Việt Nam (UTC+7)                            */
/* ------------------------------------------------------------------ */

/** Ngày dạng YYYY-MM-DD theo giờ Việt Nam. */
export const vnDateKey = (date) => {
  const shifted = new Date(date.getTime() + VN_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
};

/** Tháng dạng YYYY-MM theo giờ Việt Nam. */
export const vnMonthKey = (date) => {
  const shifted = new Date(date.getTime() + VN_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}`;
};

/** Mốc 00:00 giờ Việt Nam của ngày (y, m, d) — đổi ra Date UTC. */
const vnMidnight = (year, month, day) => new Date(Date.UTC(year, month, day) - VN_OFFSET_MS);

const parseDateKey = (text, field) => {
  const value = asText(text);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw badRequest(`Tham số ${field} phải có dạng YYYY-MM-DD.`, {
      [field]: 'Định dạng ngày không hợp lệ (YYYY-MM-DD).',
    });
  }
  const [year, month, day] = value.split('-').map(Number);
  const date = vnMidnight(year, month - 1, day);
  if (vnDateKey(date) !== value) {
    throw badRequest(`Tham số ${field} không phải ngày hợp lệ.`, {
      [field]: 'Ngày không tồn tại.',
    });
  }
  return date;
};

const PERIOD_ALIASES = {
  DAY: 'DAY',
  TODAY: 'DAY',
  WEEK: 'WEEK',
  THIS_WEEK: 'WEEK',
  MONTH: 'MONTH',
  THIS_MONTH: 'MONTH',
  YEAR: 'YEAR',
  THIS_YEAR: 'YEAR',
};

const parsePeriod = (raw, fallback = 'DAY') => {
  const text = asText(raw).toUpperCase();
  if (!text) return fallback;
  const period = PERIOD_ALIASES[text];
  if (!period) {
    throw badRequest('Mốc thời gian không hợp lệ.', {
      period: 'Chỉ nhận DAY | WEEK | MONTH | YEAR.',
    });
  }
  return period;
};

const presetRange = (period, now) => {
  const shifted = new Date(now.getTime() + VN_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const day = shifted.getUTCDate();

  if (period === 'WEEK') {
    const weekday = shifted.getUTCDay(); // 0 = Chủ nhật
    const mondayOffset = (weekday + 6) % 7;
    const start = vnMidnight(year, month, day - mondayOffset);
    return { from: start, to: new Date(start.getTime() + 7 * DAY_MS) };
  }
  if (period === 'MONTH') {
    const start = vnMidnight(year, month, 1);
    return { from: start, to: vnMidnight(year, month + 1, 1) };
  }
  if (period === 'YEAR') {
    const start = vnMidnight(year, 0, 1);
    return { from: start, to: vnMidnight(year + 1, 0, 1) };
  }
  const start = vnMidnight(year, month, day);
  return { from: start, to: new Date(start.getTime() + DAY_MS) };
};

export const formatRange = (from, to) => {
  const lastIncluded = new Date(to.getTime() - 1);
  return { from: vnDateKey(from), to: vnDateKey(lastIncluded) };
};

/**
 * Tính khoảng thời gian báo cáo (theo giờ Việt Nam).
 * - Có `from` + `to` (YYYY-MM-DD, tính cả hai đầu) → dùng khoảng tuỳ chọn.
 * - Không có → dùng `period` (DAY | WEEK | MONTH | YEAR), mặc định DAY.
 * Trả kèm khoảng liền trước cùng độ dài để so sánh, và `granularity` day|month.
 */
export const resolveRange = (query = {}, now = new Date()) => {
  const fromText = asText(query.from);
  const toText = asText(query.to);
  const hasCustom = fromText !== '' || toText !== '';
  const defaultPeriod = query.defaultPeriod ?? 'DAY';

  if (hasCustom) {
    if (fromText === '' || toText === '') {
      throw badRequest('Cần nhập đủ cả from và to.', {
        from: 'Thiếu from hoặc to.',
      });
    }
    const from = parseDateKey(fromText, 'from');
    const toExclusive = new Date(parseDateKey(toText, 'to').getTime() + DAY_MS);
    if (toExclusive <= from) {
      throw badRequest('Ngày kết thúc phải bằng hoặc sau ngày bắt đầu.', {
        to: 'Khoảng thời gian không hợp lệ.',
      });
    }
    const spanDays = Math.round((toExclusive - from) / DAY_MS);
    if (spanDays > MAX_RANGE_DAYS) {
      throw badRequest(`Khoảng thời gian tối đa ${MAX_RANGE_DAYS} ngày.`, {
        to: 'Khoảng quá dài.',
      });
    }
    const spanMs = toExclusive - from;
    return {
      period: 'CUSTOM',
      fromDate: from,
      toDate: toExclusive,
      previousFromDate: new Date(from.getTime() - spanMs),
      previousToDate: from,
      granularity: spanDays <= 62 ? 'day' : 'month',
      ...formatRange(from, toExclusive),
    };
  }

  const period = parsePeriod(query.period, defaultPeriod);
  const { from, to } = presetRange(period, now);
  const spanMs = to.getTime() - from.getTime();

  let previousFrom;
  let previousTo;
  if (period === 'MONTH' || period === 'YEAR') {
    // Tháng/năm trước: cùng số ngày trước mốc bắt đầu.
    const shiftedFrom = new Date(from.getTime() + VN_OFFSET_MS);
    const year = shiftedFrom.getUTCFullYear();
    const month = shiftedFrom.getUTCMonth();
    const prevStart =
      period === 'YEAR' ? vnMidnight(year - 1, 0, 1) : vnMidnight(year, month - 1, 1);
    previousFrom = prevStart;
    previousTo = from;
  } else {
    previousFrom = new Date(from.getTime() - spanMs);
    previousTo = from;
  }

  return {
    period,
    fromDate: from,
    toDate: to,
    previousFromDate: previousFrom,
    previousToDate: previousTo,
    granularity: period === 'YEAR' ? 'month' : 'day',
    ...formatRange(from, to),
  };
};

/* ------------------------------------------------------------------ */
/*  Cache in-memory + timeout                                          */
/* ------------------------------------------------------------------ */

const reportCache = new Map();

export const clearReportCache = () => reportCache.clear();

export const getReportCacheSize = () => reportCache.size;

const timeoutError = () =>
  new AppError(503, 'REPORT_TIMEOUT', 'Máy chủ tính báo cáo quá lâu. Vui lòng thử lại sau.');

const withTimeout = (promise, timeoutMs) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(timeoutError()), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });

const storeCache = (key, value, expiresAt) => {
  if (reportCache.has(key)) reportCache.delete(key);
  reportCache.set(key, { value, expiresAt });
  while (reportCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = reportCache.keys().next().value;
    reportCache.delete(oldestKey);
  }
};

/**
 * Cache-aside cho báo cáo: dùng cache còn hạn; hết hạn thì tính lại có timeout.
 * Lỗi nguồn / quá thời gian mà có cache cũ → trả cache cũ kèm stale=true.
 */
export const withReportCache = async (
  key,
  compute,
  { ttlMs = REPORT_CACHE_TTL_MS, timeoutMs = REPORT_TIMEOUT_MS, now = () => Date.now() } = {}
) => {
  const nowMs = now();
  const entry = reportCache.get(key);
  if (entry && entry.expiresAt > nowMs) {
    return { value: entry.value, stale: false };
  }

  try {
    const value = await withTimeout(compute(), timeoutMs);
    storeCache(key, value, now() + ttlMs);
    return { value, stale: false };
  } catch (error) {
    if (entry) {
      return { value: entry.value, stale: true };
    }
    if (error instanceof AppError) throw error;
    if (error?.code === 'REPORT_TIMEOUT') throw error;
    // Lỗi nguồn khác khi chưa có cache: trả lỗi rõ ràng thay vì rò chi tiết SQL.
    console.error('[reports] Lỗi tính báo cáo:', error);
    throw new AppError(503, 'REPORT_SOURCE_ERROR', 'Không thể tính báo cáo lúc này. Vui lòng thử lại sau.');
  }
};

/* ------------------------------------------------------------------ */
/*  Phân quyền chi nhánh                                              */
/* ------------------------------------------------------------------ */

const resolveBranchId = async (db, auth, query) => {
  const requested = asText(query.storeId) || asText(query.branchId);
  return effectiveRevenueBranchId(db, auth, requested || undefined);
};

/* ------------------------------------------------------------------ */
/*  Các báo cáo                                                        */
/* ------------------------------------------------------------------ */

const percentChange = (current, previous) => {
  if (previous === 0) return current > 0 ? 100 : 0;
  return Number((((current - previous) / previous) * 100).toFixed(1));
};

const aggregateOrders = (rows, range) => {
  let revenue = 0;
  let previousRevenue = 0;
  let orderCount = 0;
  let previousOrderCount = 0;

  const currentFrom = range.fromDate.getTime();
  const currentTo = range.toDate.getTime();
  const prevFrom = range.previousFromDate.getTime();
  const prevTo = range.previousToDate.getTime();

  for (const row of rows) {
    const createdAt = new Date(row.created_at).getTime();
    const status = String(row.status ?? '').toUpperCase();
    const amount = Number(row.total_amount ?? 0);
    if (createdAt >= currentFrom && createdAt < currentTo) {
      if (status === 'COMPLETED') revenue += amount;
      if (status !== 'CANCELLED') orderCount += 1;
    } else if (createdAt >= prevFrom && createdAt < prevTo) {
      if (status === 'COMPLETED') previousRevenue += amount;
      if (status !== 'CANCELLED') previousOrderCount += 1;
    }
  }

  return { revenue, previousRevenue, orderCount, previousOrderCount };
};

const baseRangePayload = (range, branchId) => ({
  period: range.period,
  from: range.from,
  to: range.to,
  storeId: branchId ?? null,
});

export const getDashboardReport = async (db, auth, query = {}, now = new Date()) => {
  const range = resolveRange(query, now);
  const branchId = await resolveBranchId(db, auth, query);
  const key = `dashboard:${branchId ?? 'ALL'}:${range.fromDate.getTime()}:${range.toDate.getTime()}`;

  const { value, stale } = await withReportCache(key, async () => {
    const orderFilter = branchId ? ' AND branch_id = ?' : '';
    const orderParams = branchId ? [branchId] : [];

    const orderRows = await db.all(
      `SELECT created_at, status, total_amount FROM orders
       WHERE created_at >= ? AND created_at < ?${orderFilter}`,
      range.previousFromDate,
      range.toDate,
      ...orderParams
    );
    const totals = aggregateOrders(orderRows, range);

    const lowStock = await db.get(
      `SELECT COUNT(*) AS total
       FROM inventory i
       JOIN products p ON p.sku = i.sku
       WHERE i.quantity <= p.min_threshold${branchId ? ' AND i.branch_id = ?' : ''}`,
      ...orderParams
    );

    const activeStaff = await db.get(
      `SELECT COUNT(*) AS total
       FROM staff
       WHERE deleted_at IS NULL
         AND status = N'ACTIVE'
         AND last_active_at >= ?${branchId ? ' AND branch_id = ?' : ''}`,
      new Date(now.getTime() - config.activeWindowMs),
      ...orderParams
    );

    const profit = await getProfitMetrics(db, range.fromDate, range.toDate, branchId);

    return {
      range: baseRangePayload(range, branchId),
      revenue: totals.revenue,
      previousRevenue: totals.previousRevenue,
      revenueChangePercent: percentChange(totals.revenue, totals.previousRevenue),
      orderCount: totals.orderCount,
      previousOrderCount: totals.previousOrderCount,
      averageOrderValue:
        totals.orderCount > 0 ? Math.round(totals.revenue / totals.orderCount) : 0,
      lowStockItemCount: Number(lowStock?.total ?? 0),
      activeStaffCount: Number(activeStaff?.total ?? 0),
      profitAmount: profit.profitAmount,
      profitIsEstimated: profit.profitIsEstimated,
    };
  });

  return { data: value, stale };
};

const buildBuckets = (range) => {
  const buckets = [];
  if (range.granularity === 'month') {
    const start = new Date(range.fromDate.getTime() + VN_OFFSET_MS);
    const end = new Date(range.toDate.getTime() - 1 + VN_OFFSET_MS);
    let year = start.getUTCFullYear();
    let month = start.getUTCMonth();
    const endYear = end.getUTCFullYear();
    const endMonth = end.getUTCMonth();
    while (year < endYear || (year === endYear && month <= endMonth)) {
      buckets.push({ key: `${year}-${pad2(month + 1)}`, label: `${pad2(month + 1)}/${year}` });
      month += 1;
      if (month > 11) {
        month = 0;
        year += 1;
      }
    }
    return buckets;
  }

  const startKey = vnDateKey(range.fromDate);
  const endKey = vnDateKey(new Date(range.toDate.getTime() - 1));
  const [sy, sm, sd] = startKey.split('-').map(Number);
  let cursor = Date.UTC(sy, sm - 1, sd);
  const endUtc = Date.UTC(
    ...endKey.split('-').map((n, i) => (i === 1 ? Number(n) - 1 : Number(n)))
  );
  while (cursor <= endUtc) {
    const date = new Date(cursor);
    const key = `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
    buckets.push({ key, label: `${pad2(date.getUTCDate())}/${pad2(date.getUTCMonth() + 1)}` });
    cursor += DAY_MS;
  }
  return buckets;
};

export const getRevenueReport = async (db, auth, query = {}, now = new Date()) => {
  const range = resolveRange(query, now);
  const branchId = await resolveBranchId(db, auth, query);
  const key = `revenue:${branchId ?? 'ALL'}:${range.fromDate.getTime()}:${range.toDate.getTime()}:${range.granularity}`;

  const { value, stale } = await withReportCache(key, async () => {
    const rows = await db.all(
      `SELECT created_at, total_amount FROM orders
       WHERE created_at >= ? AND created_at < ?
         AND status = 'COMPLETED'${branchId ? ' AND branch_id = ?' : ''}`,
      range.fromDate,
      range.toDate,
      ...(branchId ? [branchId] : [])
    );

    const buckets = buildBuckets(range);
    const totalsByKey = new Map(buckets.map((bucket) => [bucket.key, 0]));
    for (const row of rows) {
      const createdAt = new Date(row.created_at);
      const bucketKey =
        range.granularity === 'month' ? vnMonthKey(createdAt) : vnDateKey(createdAt);
      if (totalsByKey.has(bucketKey)) {
        totalsByKey.set(bucketKey, totalsByKey.get(bucketKey) + Number(row.total_amount ?? 0));
      }
    }

    const totalRevenue = rows.reduce((sum, row) => sum + Number(row.total_amount ?? 0), 0);
    return {
      range: baseRangePayload(range, branchId),
      granularity: range.granularity,
      totalRevenue,
      points: buckets.map((bucket) => ({
        key: bucket.key,
        label: bucket.label,
        revenue: totalsByKey.get(bucket.key) ?? 0,
      })),
    };
  });

  return { data: value, stale };
};

export const getTopProductsReport = async (db, auth, query = {}, now = new Date()) => {
  const hasCustom = asText(query.from) !== '' || asText(query.to) !== '';
  const range = hasCustom
    ? resolveRange(query, now)
    : resolveRange({ ...query, from: undefined, to: undefined, defaultPeriod: 'MONTH' }, now);

  const requestedLimit = Number(query.limit ?? 5);
  const limit = Number.isFinite(requestedLimit)
    ? Math.min(Math.max(Math.floor(requestedLimit), 1), 50)
    : 5;

  const branchId = await resolveBranchId(db, auth, query);
  const key = `top:${branchId ?? 'ALL'}:${range.fromDate.getTime()}:${range.toDate.getTime()}:${limit}`;

  const { value, stale } = await withReportCache(key, async () => {
    const rows = await db.all(
      `SELECT oi.sku AS sku, oi.name AS name, oi.quantity AS quantity, oi.total AS total
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE o.status = 'COMPLETED'
         AND o.created_at >= ? AND o.created_at < ?${branchId ? ' AND o.branch_id = ?' : ''}`,
      range.fromDate,
      range.toDate,
      ...(branchId ? [branchId] : [])
    );

    const grouped = new Map();
    for (const row of rows) {
      const sku = row.sku ?? null;
      const name = String(row.name ?? '');
      const groupKey = sku ?? `name:${name}`;
      const current = grouped.get(groupKey) ?? { sku, name, soldQuantity: 0, totalRevenue: 0 };
      current.name = name || current.name;
      current.soldQuantity += Number(row.quantity ?? 0);
      current.totalRevenue += Number(row.total ?? 0);
      grouped.set(groupKey, current);
    }

    const items = [...grouped.values()]
      .sort(
        (a, b) =>
          b.soldQuantity - a.soldQuantity ||
          b.totalRevenue - a.totalRevenue ||
          a.name.localeCompare(b.name)
      )
      .slice(0, limit);

    return {
      range: baseRangePayload(range, branchId),
      limit,
      items,
    };
  });

  return { data: value, stale };
};

export const getStoresComparisonReport = async (db, _auth, query = {}, now = new Date()) => {
  const range = resolveRange({ ...query, defaultPeriod: 'MONTH' }, now);
  const key = `comparison:${range.fromDate.getTime()}:${range.toDate.getTime()}`;

  const { value, stale } = await withReportCache(key, async () => {
    const stores = await db.all(
      'SELECT id, name, is_main_branch FROM branches ORDER BY is_main_branch DESC, name'
    );
    const rows = await db.all(
      `SELECT branch_id, total_amount FROM orders
       WHERE status = 'COMPLETED' AND created_at >= ? AND created_at < ?`,
      range.fromDate,
      range.toDate
    );

    const revenueByBranch = new Map();
    for (const row of rows) {
      const id = row.branch_id;
      revenueByBranch.set(id, (revenueByBranch.get(id) ?? 0) + Number(row.total_amount ?? 0));
    }

    const totalRevenue = rows.reduce((sum, row) => sum + Number(row.total_amount ?? 0), 0);
    const items = stores
      .map((store) => {
        const revenue = revenueByBranch.get(store.id) ?? 0;
        return {
          storeId: store.id,
          name: store.name,
          isMainBranch: !!store.is_main_branch,
          revenue,
          sharePercent: totalRevenue > 0 ? Number(((revenue / totalRevenue) * 100).toFixed(1)) : 0,
        };
      })
      .sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name));

    return {
      range: baseRangePayload(range, null),
      totalRevenue,
      stores: items,
    };
  });

  return { data: value, stale };
};

/* ------------------------------------------------------------------ */
/*  Routes                                                              */
/* ------------------------------------------------------------------ */

export const registerReportsV1Routes = (router) => {
  router.get(
    '/api/v1/reports/dashboard',
    ({ db, auth, query }) => getDashboardReport(db, auth, query),
    { permission: 'revenue' }
  );

  router.get(
    '/api/v1/reports/revenue',
    ({ db, auth, query }) => getRevenueReport(db, auth, query),
    { permission: 'revenue' }
  );

  router.get(
    '/api/v1/reports/top-products',
    ({ db, auth, query }) => getTopProductsReport(db, auth, query),
    { permission: 'revenue' }
  );

  router.get(
    '/api/v1/reports/stores-comparison',
    ({ db, auth, query }) => getStoresComparisonReport(db, auth, query),
    { permission: 'revenue', roles: ['ADMIN'] }
  );
};
