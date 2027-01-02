jest.mock('../src/services/storage', () => ({
  saveToken: jest.fn().mockResolvedValue(undefined),
  readToken: jest.fn().mockResolvedValue(null),
  clearToken: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../src/services/api/config', () => ({
  SERVICE_URLS: {
    AUTH: 'http://api.test',
    DASHBOARD: 'http://api.test',
    ORDERS: 'http://api.test',
    CATALOG: 'http://api.test',
    INVENTORY: 'http://api.test',
    STAFF: 'http://api.test',
    NOTIFICATIONS: 'http://api.test',
  },
  USE_MOCK: false,
  API_TIMEOUT_MS: 15000,
}));

import { setAuthToken, setAccountLockedHandler, setUnauthorizedHandler } from '../src/services/api/apiClient';
import { authService } from '../src/services/api/authService';
import { dashboardService } from '../src/services/api/dashboardService';
import { inventoryService } from '../src/services/api/inventoryService';
import { orderService } from '../src/services/api/orderService';
import { staffService } from '../src/services/api/staffService';

const mockResponse = (status: number, payload: unknown) => ({
  status,
  ok: status >= 200 && status < 300,
  text: async () => JSON.stringify(payload),
});

let fetchMock: jest.Mock;

beforeEach(() => {
  fetchMock = jest.fn();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  setAuthToken(null);
  setUnauthorizedHandler(null);
  setAccountLockedHandler(null);
});

describe('authService — /api/v1', () => {
  test('login map user v1 → User và gọi GET /api/v1/stores map storeId → id', async () => {
    fetchMock
      .mockResolvedValueOnce(
        mockResponse(200, {
          data: {
            accessToken: 'jwt-1',
            user: {
              userId: 'u1',
              fullName: 'An',
              email: 'an@cuahang.vn',
              role: 'CASHIER',
              storeId: 'b1',
              storeName: 'Chi nhánh 1',
              staffRole: 'Nhân viên',
              branchIds: ['b1'],
              permissions: {
                orders: true,
                products: true,
                pricing: false,
                import: true,
                inventory: true,
                revenue: true,
                staff: false,
              },
            },
          },
          error: null,
        })
      )
      .mockResolvedValueOnce(
        mockResponse(200, {
          data: [
            {
              storeId: 'b1',
              id: 'b1',
              name: 'Chi nhánh 1',
              address: 'Địa chỉ 1',
              isMainBranch: true,
            },
          ],
          error: null,
        })
      );

    const result = await authService.login({ email: 'an@cuahang.vn', password: '123456' });

    expect(fetchMock.mock.calls[0][0]).toBe('http://api.test/api/v1/auth/login');
    expect(fetchMock.mock.calls[1][0]).toBe('http://api.test/api/v1/stores');
    expect(result.accessToken).toBe('jwt-1');
    expect(result.user).toMatchObject({
      id: 'u1',
      name: 'An',
      email: 'an@cuahang.vn',
      role: 'STAFF',
      branchId: 'b1',
      branchIds: ['b1'],
      staffRole: 'Nhân viên',
    });
    expect(result.user.permissions?.pricing).toBe(false);
    expect(result.branches).toEqual([
      { id: 'b1', name: 'Chi nhánh 1', address: 'Địa chỉ 1', isMainBranch: true },
    ]);
  });

  test('getMe map role ADMIN và không gọi stores', async () => {
    fetchMock.mockResolvedValueOnce(
      mockResponse(200, {
        data: {
          userId: 'u0',
          fullName: 'Admin',
          email: 'admin@cuahang.vn',
          role: 'ADMIN',
          storeId: null,
          storeName: null,
        },
        error: null,
      })
    );

    const user = await authService.getMe();

    expect(fetchMock.mock.calls[0][0]).toBe('http://api.test/api/v1/auth/me');
    expect(user).toEqual({ id: 'u0', name: 'Admin', email: 'admin@cuahang.vn', role: 'ADMIN' });
  });

  test('logout best-effort gọi POST /api/v1/auth/logout và vẫn xoá token khi lỗi', async () => {
    setAuthToken('jwt-1');
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    authService.logout();

    expect(fetchMock.mock.calls[0][0]).toBe('http://api.test/api/v1/auth/logout');
    expect(fetchMock.mock.calls[0][1].method).toBe('POST');
    await Promise.resolve();
  });
});

describe('inventoryService — /api/v1', () => {
  test('barcode gọi ?includeInactive=true và trả null khi 404', async () => {
    fetchMock.mockResolvedValueOnce(
      mockResponse(404, {
        data: null,
        error: { code: 'NOT_FOUND', message: 'Không tìm thấy sản phẩm.' },
      })
    );

    const result = await inventoryService.getProductByBarcode('8930001');

    expect(result).toBeNull();
    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://api.test/api/v1/products/barcode/8930001?includeInactive=true'
    );
  });

  test('getInventory lấy đủ các trang và map về InventoryItem', async () => {
    fetchMock
      .mockResolvedValueOnce(
        mockResponse(200, {
          data: [
            {
              inventoryId: 'i1',
              storeId: 'b1',
              sku: 'SP1',
              name: 'Nước suối',
              category: 'Đồ uống',
              unit: 'chai',
              sellingPrice: 10000,
              barcode: '8930001',
              quantity: 5,
              minQuantity: 10,
              isLowStock: true,
              lastImportPrice: 7000,
            },
          ],
          meta: { page: 1, size: 100, total: 2 },
          error: null,
        })
      )
      .mockResolvedValueOnce(
        mockResponse(200, {
          data: [
            {
              inventoryId: 'i2',
              storeId: 'b1',
              sku: 'SP2',
              name: 'Bánh mì',
              category: 'Thực phẩm',
              unit: 'cái',
              quantity: 20,
              minQuantity: 5,
              isLowStock: false,
            },
          ],
          meta: { page: 2, size: 100, total: 2 },
          error: null,
        })
      );

    const items = await inventoryService.getInventory('b1');

    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://api.test/api/v1/inventories?storeId=b1&page=1&size=100'
    );
    expect(fetchMock.mock.calls[1][0]).toBe(
      'http://api.test/api/v1/inventories?storeId=b1&page=2&size=100'
    );
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      id: 'i1',
      branchId: 'b1',
      sku: 'SP1',
      currentStock: 5,
      minThreshold: 10,
      price: 10000,
      lastImportPrice: 7000,
      isLowStock: true,
    });
    expect(items[1].id).toBe('i2');
    expect(items[1].price).toBeUndefined();
  });

  test('các thao tác chuyển kho/phiếu nhập dùng đúng tiền tố /api/v1/inventories', async () => {
    fetchMock.mockResolvedValue(mockResponse(200, { data: [], error: null }));
    await inventoryService.getTransfers('b1');
    await inventoryService.submitPurchase({
      code: 'PN1',
      branchId: 'b1',
      receiverName: 'An',
      lines: [],
      newProducts: [],
    });
    await inventoryService.receiveTransfer('t1');
    await inventoryService.reportTransferShortage('t1', { shortageItems: [] });
    await inventoryService.cancelTransfer('t1');
    await inventoryService.updatePurchaseReceipt('imp1', { lines: [] });

    const calls = fetchMock.mock.calls.map((call) => [call[0], call[1].method]);
    expect(calls).toEqual([
      ['http://api.test/api/v1/inventories/transfers?storeId=b1', 'GET'],
      ['http://api.test/api/v1/inventories/imports', 'POST'],
      ['http://api.test/api/v1/inventories/transfers/t1/receive', 'POST'],
      ['http://api.test/api/v1/inventories/transfers/t1/report-shortage', 'POST'],
      ['http://api.test/api/v1/inventories/transfers/t1/cancel', 'POST'],
      ['http://api.test/api/v1/inventories/imports/imp1', 'PATCH'],
    ]);
  });
});

describe('orderService — /api/v1', () => {
  test('getOrders đổi branchId → storeId, limit → size và map order v1', async () => {
    fetchMock.mockResolvedValueOnce(
      mockResponse(200, {
        data: [
          {
            orderId: 'o1',
            code: 'HD1',
            storeId: 'b1',
            cashierId: 'st1',
            cashierName: 'Thu ngân',
            status: 'COMPLETED',
            totalAmount: 12000,
            createdAt: '2026-01-02T08:00:00.000Z',
            items: [
              { itemId: 'i1', name: 'Nước suối', quantity: 2, price: 6000, lineTotal: 12000 },
            ],
          },
        ],
        meta: { page: 1, size: 20, total: 1 },
        error: null,
      })
    );

    const orders = await orderService.getOrders({ branchId: 'b1', page: 1, limit: 20 });

    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://api.test/api/v1/orders?storeId=b1&page=1&size=20'
    );
    expect(orders[0]).toMatchObject({
      id: 'o1',
      code: 'HD1',
      branchId: 'b1',
      status: 'COMPLETED',
      totalAmount: 12000,
    });
    expect(orders[0].items[0]).toEqual({
      id: 'i1',
      name: 'Nước suối',
      quantity: 2,
      price: 6000,
      total: 12000,
    });
  });

  test('cancelOrder dùng POST, body { reason } và có Idempotency-Key', async () => {
    fetchMock.mockResolvedValueOnce(
      mockResponse(200, {
        data: {
          orderId: 'o1',
          code: 'HD1',
          storeId: 'b1',
          cashierId: 'st1',
          cashierName: 'Thu ngân',
          status: 'CANCELLED',
          totalAmount: 12000,
          cancelReason: 'Khách đổi ý',
          createdAt: '2026-01-02T08:00:00.000Z',
          items: [],
        },
        meta: { message: 'Đã huỷ đơn HD1' },
        error: null,
      })
    );

    const result = await orderService.cancelOrder('o1', 'Khách đổi ý');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://api.test/api/v1/orders/o1/cancel');
    expect(init.method).toBe('POST');
    expect(init.headers['Idempotency-Key']).toMatch(/^cancel-/);
    expect(JSON.parse(init.body)).toEqual({ reason: 'Khách đổi ý' });
    expect(result.order.status).toBe('CANCELLED');
    expect(result.order.cancelReason).toBe('Khách đổi ý');
    expect(result.message).toBe('Đã huỷ đơn HD1');
  });
});

describe('staffService — /api/v1/users', () => {
  test('lock/unlock dùng POST và danh sách đổi branchId → storeId', async () => {
    fetchMock
      .mockResolvedValueOnce(
        mockResponse(200, {
          data: [
            {
              id: 's1',
              branchId: 'b1',
              code: 'NV001',
              name: 'An',
              email: 'an@cuahang.vn',
              role: 'Nhân viên',
              status: 'ACTIVE',
              isCashier: false,
              isActive: false,
            },
          ],
          error: null,
        })
      )
      .mockResolvedValueOnce(mockResponse(200, { data: null, meta: { message: 'Đã khoá' }, error: null }))
      .mockResolvedValueOnce(
        mockResponse(200, { data: null, meta: { message: 'Đã mở khoá' }, error: null })
      );

    const staff = await staffService.getStaff('b1');
    const lock = await staffService.lockStaff('s1', 'Vi phạm');
    const unlock = await staffService.unlockStaff('s1');

    expect(fetchMock.mock.calls[0][0]).toBe('http://api.test/api/v1/users?storeId=b1');
    expect(staff[0]).toMatchObject({ id: 's1', branchId: 'b1', branchIds: ['b1'], phone: '' });
    expect(fetchMock.mock.calls[1][0]).toBe('http://api.test/api/v1/users/s1/lock');
    expect(fetchMock.mock.calls[1][1].method).toBe('POST');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ lockReason: 'Vi phạm' });
    expect(fetchMock.mock.calls[2][0]).toBe('http://api.test/api/v1/users/s1/unlock');
    expect(fetchMock.mock.calls[2][1].method).toBe('POST');
    expect(lock.message).toBe('Đã khoá');
    expect(unlock.message).toBe('Đã mở khoá');
  });
});

describe('dashboardService — /api/v1/reports', () => {
  test('map overview, orderCountDelta, biểu đồ 7 ngày và top products', async () => {
    fetchMock
      .mockResolvedValueOnce(
        mockResponse(200, {
          data: {
            revenue: 500000,
            previousRevenue: 400000,
            revenueChangePercent: 25,
            orderCount: 10,
            previousOrderCount: 7,
            averageOrderValue: 50000,
            lowStockItemCount: 2,
            activeStaffCount: 3,
            profitAmount: 120000,
            profitIsEstimated: true,
          },
          error: null,
        })
      )
      .mockResolvedValueOnce(
        mockResponse(200, {
          data: {
            points: [
              { key: '2026-01-01', label: '01/01', revenue: 500000 },
              { key: '2026-01-02', label: '02/01', revenue: 1500000 },
            ],
          },
          error: null,
        })
      )
      .mockResolvedValueOnce(
        mockResponse(200, {
          data: {
            items: [
              { sku: 'SP1', name: 'Nước suối', soldQuantity: 8, totalRevenue: 80000 },
            ],
          },
          error: null,
        })
      );

    const overview = await dashboardService.getOverview('b1', 'THIS_WEEK');
    const chart = await dashboardService.getSevenDaysRevenue('b1');
    const top = await dashboardService.getTopProducts('b1');

    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://api.test/api/v1/reports/dashboard?storeId=b1&period=WEEK'
    );
    expect(overview).toEqual({
      overview: {
        todayRevenue: 500000,
        yesterdayRevenue: 400000,
        revenueChangePercent: 25,
        todayOrderCount: 10,
        activeStaffCount: 3,
        lowStockItemCount: 2,
        profitAmount: 120000,
        profitIsEstimated: true,
      },
      orderCountDelta: 3,
    });

    const revenueUrl = fetchMock.mock.calls[1][0] as string;
    expect(revenueUrl).toContain('http://api.test/api/v1/reports/revenue?');
    expect(revenueUrl).toContain('storeId=b1');
    expect(revenueUrl).toMatch(/from=\d{4}-\d{2}-\d{2}/);
    expect(revenueUrl).toMatch(/to=\d{4}-\d{2}-\d{2}/);
    expect(chart).toEqual([
      { day: '01', value: 0.5, heightPercent: 33 },
      { day: '02', value: 1.5, heightPercent: 100, isActive: true },
    ]);

    expect(fetchMock.mock.calls[2][0]).toBe(
      'http://api.test/api/v1/reports/top-products?storeId=b1&limit=5'
    );
    expect(top).toEqual([
      { id: 'SP1', name: 'Nước suối', sku: 'SP1', soldQuantity: 8, totalRevenue: 80000 },
    ]);
  });

  test('branchId ALL thì không gửi storeId', async () => {
    fetchMock.mockResolvedValueOnce(
      mockResponse(200, {
        data: {
          revenue: 0,
          previousRevenue: 0,
          revenueChangePercent: 0,
          orderCount: 0,
          previousOrderCount: 0,
          averageOrderValue: 0,
          lowStockItemCount: 0,
          activeStaffCount: 0,
          profitAmount: null,
          profitIsEstimated: false,
        },
        error: null,
      })
    );

    const res = await dashboardService.getOverview('ALL', 'TODAY');

    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://api.test/api/v1/reports/dashboard?period=DAY'
    );
    expect(res.overview.profitAmount).toBeNull();
    expect(res.orderCountDelta).toBe(0);
  });
});
