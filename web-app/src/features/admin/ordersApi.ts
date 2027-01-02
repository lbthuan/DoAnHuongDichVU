import { generateIdempotencyKey, requestV1 } from '../../services/apiClient';
import type { PosOrder } from '../pos/types';

export type OrderStatusFilter = '' | 'PENDING' | 'COMPLETED' | 'CANCELLED';

export interface OrdersQuery {
  storeId?: string;
  status?: OrderStatusFilter;
  cashierId?: string;
  fromDate?: string;
  toDate?: string;
  page?: number;
  size?: number;
}

export interface PagedOrdersResult {
  items: PosOrder[];
  page: number;
  size: number;
  total: number;
}

export const listAdminOrders = async (query: OrdersQuery = {}): Promise<PagedOrdersResult> => {
  const search = new URLSearchParams();
  if (query.storeId) search.set('storeId', query.storeId);
  if (query.status) search.set('status', query.status);
  if (query.cashierId) search.set('cashierId', query.cashierId);
  if (query.fromDate) search.set('fromDate', query.fromDate);
  if (query.toDate) search.set('toDate', query.toDate);
  search.set('page', String(query.page ?? 1));
  search.set('size', String(query.size ?? 15));

  const res = await requestV1<PosOrder[]>(`/api/v1/orders?${search.toString()}`);
  return {
    items: res.data ?? [],
    page: res.meta?.page ?? query.page ?? 1,
    size: res.meta?.size ?? query.size ?? 15,
    total: res.meta?.total ?? res.data?.length ?? 0,
  };
};

export const getOrderDetail = async (orderId: string): Promise<PosOrder> => {
  const res = await requestV1<PosOrder>(`/api/v1/orders/${encodeURIComponent(orderId)}`);
  return res.data;
};

export const cancelAdminOrder = async (
  orderId: string,
  reason: string,
  idempotencyKey = generateIdempotencyKey('cancel')
): Promise<PosOrder> => {
  const res = await requestV1<PosOrder>(`/api/v1/orders/${encodeURIComponent(orderId)}/cancel`, {
    method: 'POST',
    body: { reason },
    idempotencyKey,
  });
  return res.data;
};

export interface StoreStaffOption {
  id: string;
  name: string;
  role: string;
  branchId: string;
}

export const listStoreCashiers = async (storeId?: string): Promise<StoreStaffOption[]> => {
  if (storeId) {
    const res = await requestV1<StoreStaffOption[]>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/staff`
    );
    return res.data ?? [];
  }
  const res = await requestV1<StoreStaffOption[]>('/api/v1/users');
  return res.data ?? [];
};
