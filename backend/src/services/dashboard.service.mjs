/** Service dashboard: số liệu tổng quan theo mốc + biểu đồ doanh thu. */
import { badRequest } from '../utils/errors.mjs';
import { effectiveRevenueBranchId } from '../middleware/auth.mjs';
import { getOverview, getRevenueChart, getTopSellingProducts } from '../repositories/dashboard.repository.mjs';
import { isSeparatedSoaDb } from '../v1/crossServiceLookup.mjs';
import {
  getDashboardReport,
  getRevenueReport,
  getTopProductsReport,
  vnDateKey,
} from '../v1/reports.v1.routes.mjs';

const PERIODS = new Set(['TODAY', 'THIS_WEEK', 'THIS_MONTH', 'THIS_YEAR']);
const DAY_MS = 24 * 60 * 60 * 1000;

const parsePeriod = (period) => {
  const value = period ?? 'TODAY';
  if (!PERIODS.has(value)) {
    throw badRequest('Mốc thời gian không hợp lệ.', {
      period: 'Chỉ nhận TODAY | THIS_WEEK | THIS_MONTH',
    });
  }
  return value;
};

export const overview = async (db, auth, query) => {
  const period = parsePeriod(query.period);
  const branchId = await effectiveRevenueBranchId(db, auth, query.branchId);
  if (isSeparatedSoaDb(db, 'order')) {
    const report = await getDashboardReport(db, auth, {
      period,
      storeId: branchId || undefined,
    });
    const d = report.data ?? {};
    const orderCount = Number(d.orderCount ?? 0);
    const previousOrderCount = Number(d.previousOrderCount ?? 0);
    return {
      data: {
        overview: {
          todayRevenue: Number(d.revenue ?? 0),
          yesterdayRevenue: Number(d.previousRevenue ?? 0),
          revenueChangePercent: Number(d.revenueChangePercent ?? 0),
          todayOrderCount: orderCount,
          activeStaffCount: Number(d.activeStaffCount ?? 0),
          lowStockItemCount: Number(d.lowStockItemCount ?? 0),
          profitAmount: null,
          profitIsEstimated: false,
        },
        orderCountDelta: orderCount - previousOrderCount,
      },
    };
  }
  const result = await getOverview(db, period, branchId);
  return { data: result };
};

export const revenueChart = async (db, auth, query) => {
  const branchId = await effectiveRevenueBranchId(db, auth, query.branchId);
  const requested = Number(query.days ?? 7);
  const days = Number.isFinite(requested) ? Math.min(Math.max(Math.floor(requested), 1), 7) : 7;
  if (isSeparatedSoaDb(db, 'order')) {
    const now = new Date();
    const from = vnDateKey(new Date(now.getTime() - (days - 1) * DAY_MS));
    const to = vnDateKey(now);
    const report = await getRevenueReport(
      db,
      auth,
      { from, to, storeId: branchId || undefined },
      now
    );
    const points = Array.isArray(report.data?.points) ? report.data.points : [];
    const maxRevenue = Math.max(0, ...points.map((p) => Number(p.revenue ?? 0)));
    return {
      data: points.map((p, index) => {
        const rev = Number(p.revenue ?? 0);
        const dayPart = String(p.key ?? '').slice(8, 10) || String(p.label ?? '').slice(0, 2);
        return {
          day: dayPart,
          value: rev / 1_000_000,
          heightPercent: maxRevenue > 0 ? Math.round((rev / maxRevenue) * 100) : 0,
          ...(index === points.length - 1 ? { isActive: true } : {}),
        };
      }),
    };
  }
  return { data: await getRevenueChart(db, days, branchId) };
};

export const topProducts = async (db, auth, query) => {
  const branchId = await effectiveRevenueBranchId(db, auth, query.branchId);
  if (isSeparatedSoaDb(db, 'order')) {
    const report = await getTopProductsReport(db, auth, {
      period: 'YEAR',
      limit: 5,
      storeId: branchId || undefined,
    });
    const items = Array.isArray(report.data?.items) ? report.data.items : [];
    return {
      data: items.map((item) => ({
        id: String(item.sku || item.name),
        name: item.name,
        sku: item.sku,
        soldQuantity: Number(item.soldQuantity ?? 0),
        totalRevenue: Number(item.totalRevenue ?? 0),
      })),
    };
  }
  return { data: await getTopSellingProducts(db, branchId) };
};
