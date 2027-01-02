import { requestV1 } from '../../services/apiClient';
import type {
  CustomerPointsResult,
  LoyaltyCustomer,
  LoyaltyPromotion,
  LoyaltyVoucher,
  OrderPreviewResult,
  OrderReceipt,
  PaymentMethod,
  PosOrder,
  PosProduct,
  StoreInventoryItem,
} from './types';

export const posApi = {
  /** Danh sách sản phẩm ACTIVE cho quầy POS (BR-CT-02). */
  listActiveProducts: async (keyword = ''): Promise<PosProduct[]> => {
    const qs = new URLSearchParams({ status: 'ACTIVE', size: '100' });
    if (keyword.trim()) qs.set('keyword', keyword.trim());
    const res = await requestV1<PosProduct[]>(`/api/v1/products?${qs.toString()}`);
    return res.data ?? [];
  },

  /** Quét barcode / SKU tại quầy POS. */
  scanBarcode: async (barcode: string): Promise<PosProduct> => {
    const res = await requestV1<PosProduct>(
      `/api/v1/products/barcode/${encodeURIComponent(barcode.trim())}`
    );
    return res.data;
  },

  /** Lấy tồn kho thực tế tại chi nhánh đang bán. */
  listStoreInventory: async (storeId: string): Promise<StoreInventoryItem[]> => {
    const qs = new URLSearchParams({ size: '100' });
    if (storeId) qs.set('storeId', storeId);
    const res = await requestV1<StoreInventoryItem[]>(`/api/v1/inventories?${qs.toString()}`);
    return res.data ?? [];
  },

  /** Xem trước đơn hàng: lấy giá chuẩn Catalog, kiểm tra voucher, tính điểm thưởng. */
  previewOrder: async (payload: {
    items: Array<{ productId: string; quantity: number }>;
    customerId?: string | null;
    voucherCode?: string | null;
  }): Promise<OrderPreviewResult> => {
    const res = await requestV1<OrderPreviewResult>('/api/v1/orders/preview', {
      method: 'POST',
      body: payload,
    });
    return res.data;
  },

  /** Thanh toán đơn hàng kèm Idempotency-Key chống bấm đúp. */
  checkoutOrder: async (
    payload: {
      items: Array<{ productId: string; quantity: number }>;
      customerId?: string | null;
      voucherCode?: string | null;
      paymentMethod: PaymentMethod;
    },
    idempotencyKey: string,
    storeId?: string
  ): Promise<PosOrder> => {
    const qs = storeId ? `?storeId=${encodeURIComponent(storeId)}` : '';
    const res = await requestV1<PosOrder>(`/api/v1/orders${qs}`, {
      method: 'POST',
      body: payload,
      idempotencyKey,
    });
    return res.data;
  },

  /** Lịch sử đơn hàng tại chi nhánh. */
  listOrders: async (storeId?: string, size = 20): Promise<PosOrder[]> => {
    const qs = new URLSearchParams({ page: '1', size: String(size) });
    if (storeId) qs.set('storeId', storeId);
    const res = await requestV1<PosOrder[]>(`/api/v1/orders?${qs.toString()}`);
    return res.data ?? [];
  },

  /** Hủy đơn hàng & hoàn kho đồng bộ (UC-05b). */
  cancelOrder: async (orderId: string, reason: string, idempotencyKey: string): Promise<PosOrder> => {
    const res = await requestV1<PosOrder>(`/api/v1/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      body: { reason },
      idempotencyKey,
    });
    return res.data;
  },

  /** Dữ liệu hóa đơn chuẩn bị in nhiệt. */
  getReceipt: async (orderId: string): Promise<OrderReceipt> => {
    const res = await requestV1<OrderReceipt>(
      `/api/v1/orders/${encodeURIComponent(orderId)}/receipt`
    );
    return res.data;
  },

  /** Tra cứu khách hàng thân thiết theo SĐT hoặc mã QR. */
  lookupCustomer: async (queryText: string): Promise<LoyaltyCustomer> => {
    const clean = queryText.trim();
    const isQr = clean.toUpperCase().startsWith('QR-') || clean.toUpperCase().startsWith('CUS-');
    const qs = new URLSearchParams(isQr ? { qrCode: clean } : { phone: clean });
    const res = await requestV1<LoyaltyCustomer>(`/api/v1/loyalty/customers/lookup?${qs.toString()}`);
    return res.data;
  },

  /** Đăng ký nhanh khách hàng thân thiết mới tại quầy POS. */
  registerCustomer: async (payload: {
    fullName: string;
    phone: string;
    email?: string;
  }): Promise<LoyaltyCustomer> => {
    const res = await requestV1<LoyaltyCustomer>('/api/v1/loyalty/customers', {
      method: 'POST',
      body: payload,
    });
    return res.data;
  },

  /** Xem điểm tích lũy, hạng thẻ và lịch sử cộng/tiêu điểm của khách hàng. */
  getCustomerPoints: async (
    customerId: string,
    page = 1,
    size = 15
  ): Promise<CustomerPointsResult> => {
    const qs = new URLSearchParams({ page: String(page), size: String(size) });
    const res = await requestV1<Omit<CustomerPointsResult, 'meta'>>(
      `/api/v1/loyalty/customers/${encodeURIComponent(customerId)}/points?${qs.toString()}`
    );
    return {
      ...res.data,
      history: res.data?.history ?? [],
      meta: {
        page: res.meta?.page ?? page,
        size: res.meta?.size ?? size,
        total: res.meta?.total ?? res.data?.history?.length ?? 0,
      },
    };
  },

  /** Kho voucher khả dụng của khách hàng. */
  listCustomerVouchers: async (customerId: string): Promise<LoyaltyVoucher[]> => {
    const res = await requestV1<LoyaltyVoucher[]>(
      `/api/v1/loyalty/customers/${encodeURIComponent(customerId)}/vouchers?status=AVAILABLE`
    );
    return res.data ?? [];
  },

  /** Danh sách chương trình khuyến mãi đang ACTIVE. */
  listActivePromotions: async (): Promise<LoyaltyPromotion[]> => {
    const res = await requestV1<LoyaltyPromotion[]>(
      '/api/v1/loyalty/promotions?status=ACTIVE&size=20'
    );
    return res.data ?? [];
  },

  /** Đổi điểm tích lũy lấy voucher cá nhân. */
  redeemVoucher: async (
    customerId: string,
    voucherTemplateId: string,
    idempotencyKey: string
  ): Promise<{ voucher: LoyaltyVoucher; remainingPoints: number }> => {
    const res = await requestV1<{ voucher: LoyaltyVoucher; remainingPoints: number }>(
      '/api/v1/loyalty/vouchers/redeem',
      {
        method: 'POST',
        body: { customerId, voucherTemplateId },
        idempotencyKey,
      }
    );
    return res.data;
  },
};
