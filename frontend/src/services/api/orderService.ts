import { Order, OrderStatus } from '../../types';
import { isInCurrentMonth, isInCurrentYear, isToday, isWithinLastDays } from '../../utils/format';
import { MOCK_ORDERS } from '../mockData';
import { generateIdempotencyKey, requestJson } from './apiClient';
import { SERVICE_URLS, USE_MOCK } from './config';

export interface GetOrdersParams {
  branchId?: string;
  period?: 'TODAY' | 'THIS_WEEK' | 'THIS_MONTH' | 'THIS_YEAR';
  year?: number;
  status?: OrderStatus | 'ALL';
  cashierId?: string;
  page?: number;
  limit?: number;
}

interface V1OrderItem {
  itemId?: string;
  id?: string;
  productId?: string;
  sku?: string;
  name: string;
  quantity: number;
  price: number;
  lineTotal?: number;
  total?: number;
}

interface V1Order {
  orderId?: string;
  id?: string;
  code?: string;
  storeId?: string;
  branchId?: string;
  cashierId?: string;
  cashierName?: string;
  customerName?: string | null;
  customerPhone?: string | null;
  status: OrderStatus;
  totalAmount: number;
  cancelReason?: string | null;
  createdAt: string;
  items?: V1OrderItem[];
}

/** Map đơn hàng v1 (orderId/storeId/lineTotal) → type Order của Expo. */
export const mapOrderV1 = (raw: V1Order): Order => ({
  id: raw.orderId ?? raw.id ?? '',
  code: raw.code ?? raw.orderId ?? raw.id ?? '',
  branchId: raw.storeId ?? raw.branchId ?? '',
  cashierId: raw.cashierId ?? '',
  cashierName: raw.cashierName ?? '',
  ...(raw.customerName ? { customerName: raw.customerName } : {}),
  ...(raw.customerPhone ? { customerPhone: raw.customerPhone } : {}),
  createdAt: raw.createdAt,
  status: raw.status,
  totalAmount: Number(raw.totalAmount ?? 0),
  items: (raw.items ?? []).map((item) => ({
    id: item.itemId ?? item.id ?? item.productId ?? item.sku ?? '',
    name: item.name,
    quantity: Number(item.quantity ?? 0),
    price: Number(item.price ?? 0),
    total: Number(item.lineTotal ?? item.total ?? Number(item.price ?? 0) * Number(item.quantity ?? 0)),
  })),
  ...(raw.cancelReason ? { cancelReason: raw.cancelReason } : {}),
});

const dateKey = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/**
 * v1 lọc theo khoảng ngày (giới hạn 31 ngày nếu gửi cả fromDate + toDate).
 * - TODAY/THIS_WEEK/THIS_MONTH: quy đổi sang fromDate/toDate.
 * - Năm cụ thể/THIS_YEAR: chỉ gửi fromDate đầu năm (không vượt giới hạn 31 ngày)
 *   và lọc lại theo năm ở client nếu cần.
 */
export const buildOrderDateParams = (
  period?: GetOrdersParams['period'],
  year?: number,
  now = new Date()
): { fromDate?: string; toDate?: string; filterYear?: number } => {
  if (year !== undefined) {
    return { fromDate: `${year}-01-01`, filterYear: year };
  }
  if (!period) return {};
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (period === 'TODAY') {
    return { fromDate: dateKey(today), toDate: dateKey(today) };
  }
  if (period === 'THIS_WEEK') {
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6);
    return { fromDate: dateKey(start), toDate: dateKey(today) };
  }
  if (period === 'THIS_MONTH') {
    const start = new Date(today.getFullYear(), today.getMonth(), 1);
    return { fromDate: dateKey(start), toDate: dateKey(today) };
  }
  const currentYear = today.getFullYear();
  return { fromDate: `${currentYear}-01-01`, filterYear: currentYear };
};

export const orderService = {
  async getOrders(params: GetOrdersParams = {}): Promise<Order[]> {
    if (USE_MOCK) {
      const matchesPeriod = (createdAt: string): boolean => {
        if (params.year !== undefined) {
          return new Date(createdAt).getFullYear() === params.year;
        }
        if (!params.period) return true;
        if (params.period === 'TODAY') return isToday(createdAt);
        if (params.period === 'THIS_WEEK') return isWithinLastDays(createdAt, 7);
        if (params.period === 'THIS_MONTH') return isInCurrentMonth(createdAt);
        return isInCurrentYear(createdAt);
      };

      const filtered = MOCK_ORDERS.filter((order) => {
        if (params.branchId && params.branchId !== 'ALL' && order.branchId !== params.branchId) {
          return false;
        }
        if (params.status && params.status !== 'ALL' && order.status !== params.status) {
          return false;
        }
        if (params.cashierId && order.cashierId !== params.cashierId) {
          return false;
        }
        return matchesPeriod(order.createdAt);
      }).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      // Mock phân trang giống server để nút "Tải thêm" hoạt động đúng.
      if (params.limit && params.limit > 0) {
        const start = ((params.page ?? 1) - 1) * params.limit;
        return filtered.slice(start, start + params.limit);
      }
      return filtered;
    }

    const dates = buildOrderDateParams(params.period, params.year);
    const { data } = await requestJson<V1Order[]>(SERVICE_URLS.ORDERS, '/api/v1/orders', {
      params: {
        storeId: params.branchId && params.branchId !== 'ALL' ? params.branchId : undefined,
        status: params.status === 'ALL' ? undefined : params.status,
        cashierId: params.cashierId,
        page: params.page,
        size: params.limit,
        fromDate: dates.fromDate,
        toDate: dates.toDate,
      },
    });
    const orders = data.map(mapOrderV1);
    return dates.filterYear
      ? orders.filter((order) => new Date(order.createdAt).getFullYear() === dates.filterYear)
      : orders;
  },

  async getOrderById(orderId: string): Promise<Order> {
    if (USE_MOCK) {
      const found = MOCK_ORDERS.find((order) => order.id === orderId);
      if (!found) throw new Error('Không tìm thấy đơn hàng');
      return found;
    }

    const { data } = await requestJson<V1Order>(
      SERVICE_URLS.ORDERS,
      `/api/v1/orders/${encodeURIComponent(orderId)}`
    );
    return mapOrderV1(data);
  },

  async cancelOrder(orderId: string, cancelReason: string): Promise<{ order: Order; message?: string }> {
    if (USE_MOCK) {
      const found = MOCK_ORDERS.find((order) => order.id === orderId);
      const updated: Order = {
        ...(found ?? {
          id: orderId,
          code: orderId,
          branchId: 'b1',
          cashierId: 'st1',
          cashierName: 'Thu ngân',
          createdAt: new Date().toISOString(),
          totalAmount: 0,
          items: [],
        }),
        status: 'CANCELLED',
        cancelReason,
      };
      return { order: updated, message: `Đã huỷ đơn ${updated.code}` };
    }

    const { data, message } = await requestJson<V1Order>(
      SERVICE_URLS.ORDERS,
      `/api/v1/orders/${encodeURIComponent(orderId)}/cancel`,
      {
        method: 'POST',
        body: { reason: cancelReason },
        idempotencyKey: generateIdempotencyKey('cancel'),
      }
    );
    return { order: mapOrderV1(data), message };
  },
};
