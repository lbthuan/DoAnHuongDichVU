import { requestJson } from './apiClient';
import { SERVICE_URLS, USE_MOCK } from './config';

export interface PurchaseDraftLine {
  key: string;
  sku: string;
  name: string;
  unit: string;
  stock: number;
  quantity: number;
  priceDigits: string;
  expiryDate?: string;
  supplier: string;
  isNew?: boolean;
  sellingPrice?: number;
  category?: string;
  barcode?: string;
  imageBase64?: string;
  imageMimeType?: string;
  capacityWeight?: string;
  appearanceDescription?: string;
}

export interface PurchaseDraft {
  id: string;
  code: string;
  branchId: string;
  createdByName: string;
  updatedAt: string;
  receiverName: string;
  note?: string;
  lines: PurchaseDraftLine[];
}

export interface SavePurchaseDraftInput {
  code: string;
  branchId: string;
  receiverName: string;
  note?: string;
  lines: PurchaseDraftLine[];
}

/** Nháp phiếu nhập lưu trên server theo tài khoản — còn sau khi đăng xuất. */
export const purchaseDraftService = {
  async list(): Promise<PurchaseDraft[]> {
    if (USE_MOCK) return [];
    const { data } = await requestJson<PurchaseDraft[]>(
      SERVICE_URLS.INVENTORY,
      '/api/v1/inventories/purchase-drafts'
    );
    return data;
  },

  async save(id: string, input: SavePurchaseDraftInput): Promise<PurchaseDraft> {
    if (USE_MOCK) {
      return { ...input, id, createdByName: '', updatedAt: new Date().toISOString() };
    }
    const { data } = await requestJson<PurchaseDraft>(
      SERVICE_URLS.INVENTORY,
      `/api/v1/inventories/purchase-drafts/${encodeURIComponent(id)}`,
      { method: 'PUT', body: input }
    );
    return data;
  },

  async remove(id: string): Promise<void> {
    if (USE_MOCK) return;
    await requestJson<null>(
      SERVICE_URLS.INVENTORY,
      `/api/v1/inventories/purchase-drafts/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  },
};
