import { DailyOverview, TopProduct } from '../../types';
import {
  MOCK_ORDER_COUNT_DELTA,
  MOCK_ORDERS,
  MOCK_OVERVIEWS,
  MOCK_SEVEN_DAYS_REVENUE,
} from '../mockData';
import { requestJson } from './apiClient';
import { SERVICE_URLS, USE_MOCK } from './config';

export type DashboardPeriod = 'TODAY' | 'THIS_WEEK' | 'THIS_MONTH' | 'THIS_YEAR';

export interface SevenDayPoint {
  day: string;
  value: number;
  heightPercent: number;
  isActive?: boolean;
}

export interface DashboardOverviewResponse {
  overview: DailyOverview;
  orderCountDelta: number;
}

type V1Period = 'DAY' | 'WEEK' | 'MONTH' | 'YEAR';

interface V1Dashboard {
  revenue: number;
  previousRevenue: number;
  revenueChangePercent: number;
  orderCount: number;
  previousOrderCount: number;
  averageOrderValue: number;
  lowStockItemCount: number;
  activeStaffCount: number;
  profitAmount?: number | null;
  profitIsEstimated?: boolean;
}

interface V1RevenuePoint {
  key: string;
  label: string;
  revenue: number;
}

interface V1TopProductItem {
  sku?: string | null;
  name: string;
  soldQuantity: number;
  totalRevenue: number;
}

export const mapDashboardPeriod = (period: DashboardPeriod): V1Period => {
  if (period === 'THIS_WEEK') return 'WEEK';
  if (period === 'THIS_MONTH') return 'MONTH';
  if (period === 'THIS_YEAR') return 'YEAR';
  return 'DAY';
};

const storeParam = (branchId?: string) =>
  branchId && branchId !== 'ALL' ? branchId : undefined;

/** Map dashboard v1 → { overview, orderCountDelta } của UI Expo. */
export const mapDashboardOverview = (data: V1Dashboard): DashboardOverviewResponse => ({
  overview: {
    todayRevenue: Number(data.revenue ?? 0),
    yesterdayRevenue: Number(data.previousRevenue ?? 0),
    revenueChangePercent: Number(data.revenueChangePercent ?? 0),
    todayOrderCount: Number(data.orderCount ?? 0),
    activeStaffCount: Number(data.activeStaffCount ?? 0),
    lowStockItemCount: Number(data.lowStockItemCount ?? 0),
    profitAmount: data.profitAmount ?? null,
    profitIsEstimated: !!data.profitIsEstimated,
  },
  orderCountDelta: Number(data.orderCount ?? 0) - Number(data.previousOrderCount ?? 0),
});

/** Map các điểm doanh thu v1 → SevenDayPoint[] (day DD, value triệu đồng, heightPercent). */
export const mapRevenuePoints = (points: V1RevenuePoint[] = []): SevenDayPoint[] => {
  const revenues = points.map((point) => Number(point.revenue ?? 0));
  const maxRevenue = revenues.length > 0 ? Math.max(...revenues) : 0;
  return points.map((point, index) => {
    const revenue = revenues[index];
    return {
      day: String(point.key ?? '').slice(-2) || String(point.label ?? '').slice(0, 2),
      value: revenue / 1_000_000,
      heightPercent: maxRevenue > 0 ? Math.round((revenue / maxRevenue) * 100) : 0,
      ...(index === points.length - 1 ? { isActive: true } : {}),
    };
  });
};

export const mapTopProductsV1 = (items: V1TopProductItem[] = []): TopProduct[] =>
  items.map((item) => ({
    id: item.sku ?? item.name,
    name: item.name,
    sku: item.sku ?? '',
    soldQuantity: Number(item.soldQuantity ?? 0),
    totalRevenue: Number(item.totalRevenue ?? 0),
  }));

const dateKey = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const dashboardService = {
  async getOverview(
    branchId: string,
    period: DashboardPeriod
  ): Promise<DashboardOverviewResponse> {
    if (USE_MOCK) {
      return {
        overview: MOCK_OVERVIEWS[period],
        orderCountDelta: MOCK_ORDER_COUNT_DELTA[period],
      };
    }

    const { data } = await requestJson<V1Dashboard>(
      SERVICE_URLS.DASHBOARD,
      '/api/v1/reports/dashboard',
      {
        params: { storeId: storeParam(branchId), period: mapDashboardPeriod(period) },
      }
    );
    return mapDashboardOverview(data);
  },

  async getSevenDaysRevenue(branchId: string): Promise<SevenDayPoint[]> {
    if (USE_MOCK) {
      return MOCK_SEVEN_DAYS_REVENUE;
    }

    const today = new Date();
    const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6);
    const { data } = await requestJson<{ points?: V1RevenuePoint[] }>(
      SERVICE_URLS.DASHBOARD,
      '/api/v1/reports/revenue',
      {
        params: { storeId: storeParam(branchId), from: dateKey(from), to: dateKey(today) },
      }
    );
    return mapRevenuePoints(data.points ?? []);
  },

  async getTopProducts(branchId: string): Promise<TopProduct[]> {
    if (USE_MOCK) {
      const totals = new Map<string, TopProduct>();
      MOCK_ORDERS.filter((order) => order.status === 'COMPLETED' && order.branchId === branchId)
        .forEach((order) => order.items.forEach((item) => {
          const row = totals.get(item.name) ?? { id: item.id, name: item.name, sku: '', soldQuantity: 0, totalRevenue: 0 };
          row.soldQuantity += item.quantity;
          row.totalRevenue += item.total;
          totals.set(item.name, row);
        }));
      return [...totals.values()].sort((a, b) => b.soldQuantity - a.soldQuantity).slice(0, 5);
    }

    const { data } = await requestJson<{ items?: V1TopProductItem[] }>(
      SERVICE_URLS.DASHBOARD,
      '/api/v1/reports/top-products',
      {
        params: { storeId: storeParam(branchId), limit: 5 },
      }
    );
    return mapTopProductsV1(data.items ?? []);
  },
};
