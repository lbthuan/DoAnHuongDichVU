import { Order, OrderStatus } from '../../types';
import { isInCurrentMonth, isInCurrentYear, isToday, isWithinLastDays } from '../../utils/format';
import { MOCK_ORDERS } from '../mockData';
import { requestJson } from './apiClient';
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

    const { data } = await requestJson<Order[]>(SERVICE_URLS.ORDERS, '/api/orders', {
      params: {
        branchId: params.branchId,
        period: params.period,
        year: params.year,
        status: params.status === 'ALL' ? undefined : params.status,
        cashierId: params.cashierId,
        page: params.page,
        limit: params.limit,
      },
    });
    return data;
  },

  async getOrderById(orderId: string): Promise<Order> {
    if (USE_MOCK) {
      const found = MOCK_ORDERS.find((order) => order.id === orderId);
      if (!found) throw new Error('Không tìm thấy đơn hàng');
      return found;
    }

    const { data } = await requestJson<Order>(SERVICE_URLS.ORDERS, `/api/orders/${orderId}`);
    return data;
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

    const { data, message } = await requestJson<Order>(
      SERVICE_URLS.ORDERS,
      `/api/orders/${orderId}/cancel`,
      {
        method: 'PATCH',
        body: { cancelReason },
      }
    );
    return { order: data, message };
  },
};
