import { requestV1 } from '../../services/apiClient';

export type ReportPeriod = 'DAY' | 'WEEK' | 'MONTH' | 'YEAR';

export interface ReportRange {
  period: ReportPeriod | 'CUSTOM';
  from: string;
  to: string;
  storeId: string | null;
}

export interface ReportResult<T> {
  data: T;
  stale: boolean;
}

export interface DashboardReport {
  range: ReportRange;
  revenue: number;
  previousRevenue: number;
  revenueChangePercent: number;
  orderCount: number;
  previousOrderCount: number;
  averageOrderValue: number;
  lowStockItemCount: number;
  activeStaffCount: number;
}

export interface RevenuePoint {
  key: string;
  label: string;
  revenue: number;
}

export interface RevenueReport {
  range: ReportRange;
  granularity: 'day' | 'month';
  totalRevenue: number;
  points: RevenuePoint[];
}

export interface TopProductItem {
  sku: string | null;
  name: string;
  soldQuantity: number;
  totalRevenue: number;
}

export interface TopProductsReport {
  range: ReportRange;
  limit: number;
  items: TopProductItem[];
}

export interface StoreComparisonItem {
  storeId: string;
  name: string;
  isMainBranch: boolean;
  revenue: number;
  sharePercent: number;
}

export interface StoresComparisonReport {
  range: ReportRange;
  totalRevenue: number;
  stores: StoreComparisonItem[];
}

export interface ReportQuery {
  period?: ReportPeriod;
  from?: string;
  to?: string;
  storeId?: string;
  limit?: number;
}

const buildQuery = (query: ReportQuery): string => {
  const search = new URLSearchParams();
  if (query.period) search.set('period', query.period);
  if (query.from) search.set('from', query.from);
  if (query.to) search.set('to', query.to);
  if (query.storeId) search.set('storeId', query.storeId);
  if (query.limit !== undefined) search.set('limit', String(query.limit));
  const qs = search.toString();
  return qs ? `?${qs}` : '';
};

export const getDashboardReport = async (
  query: ReportQuery = {}
): Promise<ReportResult<DashboardReport>> => {
  const res = await requestV1<DashboardReport>(`/api/v1/reports/dashboard${buildQuery(query)}`);
  return { data: res.data, stale: !!res.stale };
};

export const getRevenueReport = async (
  query: ReportQuery = {}
): Promise<ReportResult<RevenueReport>> => {
  const res = await requestV1<RevenueReport>(`/api/v1/reports/revenue${buildQuery(query)}`);
  return { data: res.data, stale: !!res.stale };
};

export const getTopProductsReport = async (
  query: ReportQuery = {}
): Promise<ReportResult<TopProductsReport>> => {
  const res = await requestV1<TopProductsReport>(
    `/api/v1/reports/top-products${buildQuery({ limit: 5, ...query })}`
  );
  return { data: res.data, stale: !!res.stale };
};

export const getStoresComparisonReport = async (
  query: ReportQuery = {}
): Promise<ReportResult<StoresComparisonReport>> => {
  const res = await requestV1<StoresComparisonReport>(
    `/api/v1/reports/stores-comparison${buildQuery(query)}`
  );
  return { data: res.data, stale: !!res.stale };
};
