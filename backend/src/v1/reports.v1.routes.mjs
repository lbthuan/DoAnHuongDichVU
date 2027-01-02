/**
 * Report Service v1 — Báo cáo & dashboard chuẩn SOA (FR-RP-04..08, UC-15b, UC-18).
 *
 *   - GET /api/v1/reports/dashboard         (quyền `revenue`; Manager chỉ chi nhánh mình)
 *   - GET /api/v1/reports/revenue           (quyền `revenue`; period day/week/month/year, from, to, storeId)
 *   - GET /api/v1/reports/top-products      (quyền `revenue`; limit=5, from, to, storeId)
 *   - GET /api/v1/reports/stores-comparison (chỉ Admin; from, to)
 *
 * Kiến trúc SOA Read-Only:
 * - Không truy vấn SQL trực tiếp sang DB của service khác.
 * - Gọi HTTP nội bộ song song qua `callInternalService` (timeout 2000ms mỗi nguồn).
 * - Cache riêng theo từng nguồn dữ liệu trên Redis (tự fallback In-Memory Map nếu chưa bật Redis).
 * - Khi 1 nguồn lỗi hoặc quá 2000ms sau khi hết hạn tươi: chỉ nguồn đó dùng cache cũ + đánh dấu `stale: true`,
 *   các nguồn còn lại vẫn trả dữ liệu mới. Nếu chưa từng có cache thì trả lỗi 503.
 */
import { effectiveBranchId } from '../middleware/auth.mjs';
import { badRequest } from '../utils/errors.mjs';
import { callInternalService } from './httpClient.mjs';
import {
  REPORT_CACHE_TTL_MS,
  REPORT_TIMEOUT_MS,
  clearMemoryOnlyCache,
  clearReportCache,
  closeReportCache,
  getReportCacheSize,
  setReportRedisClient,
  withReportCache,
} from './reportCache.mjs';

export {
  REPORT_CACHE_TTL_MS,
  REPORT_TIMEOUT_MS,
  clearMemoryOnlyCache,
  clearReportCache,
  closeReportCache,
  getReportCacheSize,
  setReportRedisClient,
  withReportCache,
};

export const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 366;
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
/*  Phân quyền chi nhánh (không query DB)                              */
/* ------------------------------------------------------------------ */

const resolveBranchId = (auth, query) => {
  const requested = asText(query.storeId) || asText(query.branchId);
  return effectiveBranchId(auth, requested || undefined);
};

/* ------------------------------------------------------------------ */
/*  Gọi HTTP nội bộ theo từng nguồn (bọc cache + timeout 2000ms)       */
/* ------------------------------------------------------------------ */

const percentChange = (current, previous) => {
  if (previous === 0) return current > 0 ? 100 : 0;
  return Number((((current - previous) / previous) * 100).toFixed(1));
};

const baseRangePayload = (range, branchId) => ({
  period: range.period,
  from: range.from,
  to: range.to,
  storeId: branchId ?? null,
});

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
  const [ey, em, ed] = endKey.split('-').map(Number);
  let cursor = Date.UTC(sy, sm - 1, sd);
  const endUtc = Date.UTC(ey, em - 1, ed);
  while (cursor <= endUtc) {
    const date = new Date(cursor);
    const key = `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
    buckets.push({ key, label: `${pad2(date.getUTCDate())}/${pad2(date.getUTCMonth() + 1)}` });
    cursor += DAY_MS;
  }
  return buckets;
};

const extractCount = (data) => {
  if (typeof data === 'number' && Number.isFinite(data)) return data;
  return Number(data?.count ?? data?.total ?? 0);
};

const normalizeList = (data) => {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.items)) return data.items;
  return [];
};

const traceIdFromReq = (req) => asText(req?.headers?.['x-trace-id']);

const fetchOrdersSummary = ({ range, branchId, limit = 5, traceId = '', nowFn }) => {
  const key = `orders:summary:${branchId ?? 'ALL'}:${range.fromDate.getTime()}:${range.toDate.getTime()}:${range.previousFromDate.getTime()}:${range.previousToDate.getTime()}:${range.granularity}:${limit}`;
  const qs = new URLSearchParams({
    from: range.fromDate.toISOString(),
    to: range.toDate.toISOString(),
    previousFrom: range.previousFromDate.toISOString(),
    previousTo: range.previousToDate.toISOString(),
    granularity: range.granularity,
    limit: String(limit),
  });
  if (branchId) qs.set('storeId', branchId);

  return withReportCache(
    key,
    () =>
      callInternalService({
        service: 'order',
        method: 'GET',
        path: `/internal/orders/summary?${qs.toString()}`,
        caller: 'report-service',
        traceId,
        timeoutMs: REPORT_TIMEOUT_MS,
      }),
    { timeoutMs: REPORT_TIMEOUT_MS, now: nowFn }
  );
};

const fetchOnDutyStaffCount = ({ branchId, traceId = '', nowFn }) => {
  const key = `identity:on-duty:${branchId ?? 'ALL'}`;
  const qs = branchId ? `?storeId=${encodeURIComponent(branchId)}` : '';

  return withReportCache(
    key,
    async () => {
      const data = await callInternalService({
        service: 'identity',
        method: 'GET',
        path: `/internal/staff/on-duty/count${qs}`,
        caller: 'report-service',
        traceId,
        timeoutMs: REPORT_TIMEOUT_MS,
      });
      return { count: extractCount(data) };
    },
    { timeoutMs: REPORT_TIMEOUT_MS, now: nowFn }
  );
};

const fetchInventoryAlertsCount = ({ branchId, traceId = '', nowFn }) => {
  const key = `inventory:alerts:${branchId ?? 'ALL'}`;
  const qs = branchId ? `?storeId=${encodeURIComponent(branchId)}` : '';

  return withReportCache(
    key,
    async () => {
      const data = await callInternalService({
        service: 'inventory',
        method: 'GET',
        path: `/internal/inventories/alerts/count${qs}`,
        caller: 'report-service',
        traceId,
        timeoutMs: REPORT_TIMEOUT_MS,
      });
      return { count: extractCount(data) };
    },
    { timeoutMs: REPORT_TIMEOUT_MS, now: nowFn }
  );
};

const fetchProductsBatch = ({ skus, traceId = '', nowFn }) => {
  const sortedSkus = [...skus].sort();
  const key = `catalog:products:${sortedSkus.join(',')}`;

  return withReportCache(
    key,
    async () => {
      const data = await callInternalService({
        service: 'catalog',
        method: 'POST',
        path: '/internal/products/batch',
        body: { productIds: sortedSkus },
        caller: 'report-service',
        traceId,
        timeoutMs: REPORT_TIMEOUT_MS,
      });
      return normalizeList(data);
    },
    { timeoutMs: REPORT_TIMEOUT_MS, now: nowFn }
  );
};

const fetchInternalStores = ({ traceId = '', nowFn }) =>
  withReportCache(
    'identity:stores:all',
    async () => {
      const data = await callInternalService({
        service: 'identity',
        method: 'GET',
        path: '/internal/stores',
        caller: 'report-service',
        traceId,
        timeoutMs: REPORT_TIMEOUT_MS,
      });
      return normalizeList(data);
    },
    { timeoutMs: REPORT_TIMEOUT_MS, now: nowFn }
  );

/* ------------------------------------------------------------------ */
/*  4 endpoint báo cáo                                                 */
/* ------------------------------------------------------------------ */

export const getDashboardReport = async (_db, auth, query = {}, now = new Date(), req = null) => {
  const range = resolveRange(query, now);
  const branchId = resolveBranchId(auth, query);
  const traceId = traceIdFromReq(req);
  const nowFn = () => now.getTime();

  const [ordersRes, alertsRes, staffRes] = await Promise.all([
    fetchOrdersSummary({ range, branchId, limit: 5, traceId, nowFn }),
    fetchInventoryAlertsCount({ branchId, traceId, nowFn }),
    fetchOnDutyStaffCount({ branchId, traceId, nowFn }),
  ]);

  const summary = ordersRes.value ?? {};
  const revenue = Number(summary.revenue ?? 0);
  const previousRevenue = Number(summary.previousRevenue ?? 0);
  const orderCount = Number(summary.orderCount ?? 0);
  const previousOrderCount = Number(summary.previousOrderCount ?? 0);

  return {
    data: {
      range: baseRangePayload(range, branchId),
      revenue,
      previousRevenue,
      revenueChangePercent: percentChange(revenue, previousRevenue),
      orderCount,
      previousOrderCount,
      averageOrderValue: orderCount > 0 ? Math.round(revenue / orderCount) : 0,
      lowStockItemCount: Number(alertsRes.value?.count ?? 0),
      activeStaffCount: Number(staffRes.value?.count ?? 0),
    },
    stale: Boolean(ordersRes.stale || alertsRes.stale || staffRes.stale),
  };
};

export const getRevenueReport = async (_db, auth, query = {}, now = new Date(), req = null) => {
  const range = resolveRange(query, now);
  const branchId = resolveBranchId(auth, query);
  const traceId = traceIdFromReq(req);
  const nowFn = () => now.getTime();

  const ordersRes = await fetchOrdersSummary({ range, branchId, limit: 5, traceId, nowFn });
  const summary = ordersRes.value ?? {};
  const rawPoints = Array.isArray(summary.points) ? summary.points : [];
  const points =
    rawPoints.length > 0
      ? rawPoints.map((p) => ({
          key: p.key,
          label: p.label,
          revenue: Number(p.revenue ?? 0),
        }))
      : buildBuckets(range).map((b) => ({ key: b.key, label: b.label, revenue: 0 }));

  return {
    data: {
      range: baseRangePayload(range, branchId),
      granularity: range.granularity,
      totalRevenue: Number(summary.revenue ?? 0),
      points,
    },
    stale: Boolean(ordersRes.stale),
  };
};

export const getTopProductsReport = async (_db, auth, query = {}, now = new Date(), req = null) => {
  const hasCustom = asText(query.from) !== '' || asText(query.to) !== '';
  const range = hasCustom
    ? resolveRange(query, now)
    : resolveRange({ ...query, from: undefined, to: undefined, defaultPeriod: 'MONTH' }, now);

  const requestedLimit = Number(query.limit ?? 5);
  const limit = Number.isFinite(requestedLimit)
    ? Math.min(Math.max(Math.floor(requestedLimit), 1), 50)
    : 5;

  const branchId = resolveBranchId(auth, query);
  const traceId = traceIdFromReq(req);
  const nowFn = () => now.getTime();

  const ordersRes = await fetchOrdersSummary({ range, branchId, limit, traceId, nowFn });
  const rawItems = Array.isArray(ordersRes.value?.topProducts) ? ordersRes.value.topProducts : [];
  const skus = [...new Set(rawItems.map((i) => i?.sku).filter(Boolean))];

  let productNameBySku = new Map();
  let catalogStale = false;
  if (skus.length > 0) {
    try {
      const productsRes = await fetchProductsBatch({ skus, traceId, nowFn });
      catalogStale = Boolean(productsRes.stale);
      for (const product of productsRes.value ?? []) {
        const key = product?.sku ?? product?.productId;
        if (key && product?.name) {
          productNameBySku.set(key, String(product.name));
        }
      }
    } catch {
      // Cold cache khi Catalog Service gặp sự cố: giữ tên sản phẩm từ đơn hàng, đánh dấu stale.
      catalogStale = true;
    }
  }

  const items = rawItems.slice(0, limit).map((item) => {
    const sku = item.sku ?? null;
    return {
      sku,
      name: (sku && productNameBySku.get(sku)) || String(item.name ?? ''),
      soldQuantity: Number(item.soldQuantity ?? 0),
      totalRevenue: Number(item.totalRevenue ?? 0),
    };
  });

  return {
    data: {
      range: baseRangePayload(range, branchId),
      limit,
      items,
    },
    stale: Boolean(ordersRes.stale || catalogStale),
  };
};

export const getStoresComparisonReport = async (
  _db,
  _auth,
  query = {},
  now = new Date(),
  req = null
) => {
  const range = resolveRange({ ...query, defaultPeriod: 'MONTH' }, now);
  const traceId = traceIdFromReq(req);
  const nowFn = () => now.getTime();

  const [ordersRes, storesRes] = await Promise.all([
    fetchOrdersSummary({ range, branchId: null, limit: 5, traceId, nowFn }),
    fetchInternalStores({ traceId, nowFn }),
  ]);

  const byStoreRows = Array.isArray(ordersRes.value?.byStore) ? ordersRes.value.byStore : [];
  const revenueByBranch = new Map();
  let totalRevenue = 0;
  for (const row of byStoreRows) {
    const id = row?.storeId ?? row?.branchId;
    const rev = Number(row?.revenue ?? 0);
    if (id) revenueByBranch.set(id, (revenueByBranch.get(id) ?? 0) + rev);
    totalRevenue += rev;
  }

  const stores = (storesRes.value ?? [])
    .map((store) => {
      const storeId = store?.storeId ?? store?.id;
      const revenue = revenueByBranch.get(storeId) ?? 0;
      return {
        storeId,
        name: String(store?.name ?? storeId ?? ''),
        isMainBranch: Boolean(store?.isMainBranch ?? store?.is_main_branch),
        revenue,
        sharePercent: totalRevenue > 0 ? Number(((revenue / totalRevenue) * 100).toFixed(1)) : 0,
      };
    })
    .sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name));

  return {
    data: {
      range: baseRangePayload(range, null),
      totalRevenue,
      stores,
    },
    stale: Boolean(ordersRes.stale || storesRes.stale),
  };
};

/* ------------------------------------------------------------------ */
/*  Routes                                                             */
/* ------------------------------------------------------------------ */

export const registerReportsV1Routes = (router) => {
  router.get(
    '/api/v1/reports/dashboard',
    ({ db, auth, query, req }) => getDashboardReport(db, auth, query, new Date(), req),
    { permission: 'revenue' }
  );

  router.get(
    '/api/v1/reports/revenue',
    ({ db, auth, query, req }) => getRevenueReport(db, auth, query, new Date(), req),
    { permission: 'revenue' }
  );

  router.get(
    '/api/v1/reports/top-products',
    ({ db, auth, query, req }) => getTopProductsReport(db, auth, query, new Date(), req),
    { permission: 'revenue' }
  );

  router.get(
    '/api/v1/reports/stores-comparison',
    ({ db, auth, query, req }) => getStoresComparisonReport(db, auth, query, new Date(), req),
    { permission: 'revenue', roles: ['ADMIN'] }
  );
};
