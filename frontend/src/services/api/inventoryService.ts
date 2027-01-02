import {
  InventoryItem,
  StockTransferNote,
  StockTransferShortageLine,
} from "../../types";
import { MOCK_INVENTORY, MOCK_STOCK_TRANSFERS } from "../mockData";
import { ApiError, requestJson } from "./apiClient";
import { SERVICE_URLS, USE_MOCK } from "./config";

export interface CreateProductInput {
  sku: string;
  name: string;
  category: string;
  unit: string;
  price: number;
  barcode?: string;
  capacityWeight?: string;
  appearanceDescription?: string;
  imageBase64?: string;
  imageMimeType?: string;
}

export interface CatalogProduct {
  sku: string;
  name: string;
  category: string;
  unit: string;
  price: number;
  barcode?: string;
  capacityWeight?: string;
  appearanceDescription?: string;
}

export interface ProductImageData {
  mimeType: string;
  base64: string;
}

export interface UpdateProductDetailsInput {
  name: string;
  category: string;
  unit: string;
  barcode?: string;
  capacityWeight?: string;
  appearanceDescription?: string;
  minThreshold: number;
  imageBase64?: string;
  imageMimeType?: string;
}

export interface PurchaseReceiptLineInput {
  sku: string;
  branchId: string;
  quantity: number;
  importPrice: number;
  expiryDate?: string;
  supplier: string;
}

export interface SubmitPurchaseInput {
  code: string;
  branchId: string;
  receiverName: string;
  note?: string;
  lines: PurchaseReceiptLineInput[];
  newProducts: CreateProductInput[];
}

export type CreateTransferInput = Omit<StockTransferNote, "id" | "createdAt">;

/** Lô hàng còn tồn của một SKU tại một chi nhánh. */
export interface ExpiryLot {
  id: string;
  branchId: string;
  sku: string;
  productName: string;
  unit: string;
  branchName: string;
  sourceTransferId?: string | null;
  sourceReceiptCode?: string | null;
  remainingQuantity: number;
  expiryDate?: string;
}

/** Phiếu hủy hàng hết hạn đã ghi nhận. */
export interface ExpiredDisposal {
  id: string;
  code: string;
  branchId: string;
  branchName: string;
  lotId?: string | null;
  sku: string;
  productName: string;
  quantity: number;
  unit: string;
  expiryDate?: string;
  reason: string;
  note?: string;
  createdByName: string;
  createdAt: string;
  evidenceCount: number;
}

/** Ảnh minh chứng của một phiếu hủy hàng. */
export interface DisposalEvidence {
  id: string;
  fileName: string;
  mimeType: string;
  dataBase64: string;
  createdAt: string;
}

/** Nháp phiếu hủy hàng (chưa trừ tồn kho, ảnh phải thêm lại khi làm tiếp). */
export interface DisposalDraft {
  id: string;
  branchId: string;
  branchName: string;
  sku: string;
  productName: string;
  unit: string;
  quantity: number;
  note?: string;
  updatedAt: string;
}

/** Ảnh minh chứng gửi kèm phiếu hủy hàng hết hạn (base64, không có tiền tố data:). */
export interface DisposalEvidenceInput {
  fileName: string;
  mimeType: string;
  dataBase64: string;
}

/** Sửa phiếu nhập đã lưu: chỉ đổi số lượng/giá của đúng các mặt hàng đã có. */
export interface UpdatePurchaseReceiptInput {
  receiverName?: string;
  note?: string;
  lines: { itemId: string; quantity: number; importPrice?: number }[];
}

interface V1Product {
  productId?: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  price?: number;
  sellingPrice?: number;
  barcode?: string | null;
  capacityWeight?: string;
  appearanceDescription?: string;
}

interface V1InventoryItem {
  inventoryId: string;
  storeId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  sellingPrice?: number;
  barcode?: string | null;
  quantity: number;
  minQuantity: number;
  isLowStock: boolean;
  lastImportPrice?: number;
  capacityWeight?: string;
  appearanceDescription?: string;
}

const mapCatalogProductV1 = (raw: V1Product): CatalogProduct => ({
  sku: raw.sku,
  name: raw.name,
  category: raw.category,
  unit: raw.unit,
  price: raw.price ?? raw.sellingPrice ?? 0,
  ...(raw.barcode ? { barcode: raw.barcode } : {}),
  ...(raw.capacityWeight ? { capacityWeight: raw.capacityWeight } : {}),
  ...(raw.appearanceDescription ? { appearanceDescription: raw.appearanceDescription } : {}),
});

/** Map item tồn kho v1 → type InventoryItem của Expo. */
export const mapInventoryItemV1 = (raw: V1InventoryItem): InventoryItem => ({
  id: raw.inventoryId,
  branchId: raw.storeId,
  sku: raw.sku,
  name: raw.name,
  currentStock: Number(raw.quantity ?? 0),
  minThreshold: Number(raw.minQuantity ?? 0),
  unit: raw.unit,
  ...(raw.sellingPrice !== undefined && raw.sellingPrice !== null
    ? { price: raw.sellingPrice }
    : {}),
  ...(raw.lastImportPrice !== undefined && raw.lastImportPrice !== null
    ? { lastImportPrice: raw.lastImportPrice }
    : {}),
  category: raw.category,
  ...(raw.barcode ? { barcode: raw.barcode } : {}),
  ...(raw.capacityWeight ? { capacityWeight: raw.capacityWeight } : {}),
  ...(raw.appearanceDescription ? { appearanceDescription: raw.appearanceDescription } : {}),
  isLowStock: !!raw.isLowStock,
});

/** Kích thước mỗi trang khi lấy toàn bộ tồn kho (backend giới hạn tối đa 100). */
const INVENTORY_PAGE_SIZE = 100;

export const inventoryService = {
  async updateProductDetails(
    sku: string,
    input: UpdateProductDetailsInput,
  ): Promise<{ message?: string }> {
    if (USE_MOCK) return { message: "Đã cập nhật thông tin sản phẩm." };
    const { message } = await requestJson<unknown>(
      SERVICE_URLS.CATALOG,
      `/api/v1/products/${encodeURIComponent(sku)}`,
      { method: "PATCH", body: input },
    );
    return { message };
  },

  async getProductImage(sku: string): Promise<ProductImageData | null> {
    if (USE_MOCK) return null;
    const { data } = await requestJson<ProductImageData | null>(
      SERVICE_URLS.CATALOG,
      `/api/v1/products/${encodeURIComponent(sku)}/image`,
    );
    return data;
  },

  async getProductByBarcode(barcode: string): Promise<CatalogProduct | null> {
    if (USE_MOCK) {
      const item = MOCK_INVENTORY.find((entry) => entry.barcode === barcode);
      return item
        ? {
            sku: item.sku,
            name: item.name,
            category: item.category,
            unit: item.unit,
            price: item.price ?? 0,
            barcode: item.barcode,
            capacityWeight: item.capacityWeight,
            appearanceDescription: item.appearanceDescription,
          }
        : null;
    }

    try {
      const { data } = await requestJson<V1Product>(
        SERVICE_URLS.CATALOG,
        `/api/v1/products/barcode/${encodeURIComponent(barcode)}`,
        { params: { includeInactive: "true" } },
      );
      return mapCatalogProductV1(data);
    } catch (error) {
      // Backend trả 404 khi không tìm thấy sản phẩm; adapter trả null cho UI.
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  },

  async getInventory(branchId?: string): Promise<InventoryItem[]> {
    if (USE_MOCK) {
      return branchId
        ? MOCK_INVENTORY.filter((item) => item.branchId === branchId)
        : MOCK_INVENTORY;
    }

    // Backend giới hạn size tối đa 100/trang → lấy lần lượt các trang cho tới khi đủ meta.total.
    const first = await requestJson<V1InventoryItem[]>(
      SERVICE_URLS.INVENTORY,
      "/api/v1/inventories",
      {
        params: { storeId: branchId, page: 1, size: INVENTORY_PAGE_SIZE },
      },
    );
    const rows = [...first.data];
    const total = Number(first.meta?.total ?? rows.length);
    let page = 2;
    while (rows.length < total && first.data.length > 0) {
      const next = await requestJson<V1InventoryItem[]>(
        SERVICE_URLS.INVENTORY,
        "/api/v1/inventories",
        {
          params: { storeId: branchId, page, size: INVENTORY_PAGE_SIZE },
        },
      );
      if (next.data.length === 0) break;
      rows.push(...next.data);
      page += 1;
    }
    return rows.map(mapInventoryItemV1);
  },

  async updateProductPrice(
    sku: string,
    price: number,
  ): Promise<{ message?: string }> {
    if (USE_MOCK) {
      return { message: `Đã đồng bộ giá bán mới cho ${sku}` };
    }

    const { message } = await requestJson<unknown>(
      SERVICE_URLS.INVENTORY,
      `/api/v1/products/${encodeURIComponent(sku)}/price`,
      {
        method: "PATCH",
        body: { price },
      },
    );
    return { message };
  },

  async submitPurchase(
    input: SubmitPurchaseInput,
  ): Promise<{ note?: StockTransferNote; message?: string }> {
    if (USE_MOCK) {
      return { message: `Đã lưu phiếu nhập ${input.code} và cập nhật tồn kho` };
    }

    const { data, message } = await requestJson<{
      receiptId?: string;
      code: string;
      note: StockTransferNote;
    }>(SERVICE_URLS.INVENTORY, "/api/v1/inventories/imports", {
      method: "POST",
      body: input,
    });
    return { note: data?.note, message };
  },

  async updatePurchaseReceipt(
    noteId: string,
    input: UpdatePurchaseReceiptInput,
  ): Promise<{ note?: StockTransferNote; message?: string }> {
    if (USE_MOCK) {
      return { message: "Đã cập nhật phiếu nhập và điều chỉnh tồn kho" };
    }

    const { data, message } = await requestJson<StockTransferNote>(
      SERVICE_URLS.INVENTORY,
      `/api/v1/inventories/imports/${encodeURIComponent(noteId)}`,
      { method: "PATCH", body: input },
    );
    return { note: data, message };
  },

  async getTransfers(branchId?: string): Promise<StockTransferNote[]> {
    if (USE_MOCK) {
      return branchId
        ? MOCK_STOCK_TRANSFERS.filter(
            (note) =>
              note.toBranchId === branchId || note.fromBranchId === branchId,
          )
        : MOCK_STOCK_TRANSFERS;
    }

    const { data } = await requestJson<StockTransferNote[]>(
      SERVICE_URLS.INVENTORY,
      "/api/v1/inventories/transfers",
      {
        params: { storeId: branchId },
      },
    );
    return data;
  },

  async createTransfer(
    input: CreateTransferInput,
  ): Promise<{ note: StockTransferNote; message?: string }> {
    if (USE_MOCK) {
      const created: StockTransferNote = {
        ...input,
        id: `t-mock-${Date.now()}`,
        createdAt: new Date().toISOString(),
      };
      return { note: created, message: `Đã tạo phiếu chuyển ${created.code}` };
    }

    const { data, message } = await requestJson<StockTransferNote>(
      SERVICE_URLS.INVENTORY,
      "/api/v1/inventories/transfers",
      {
        method: "POST",
        body: input,
      },
    );
    return { note: data, message };
  },

  async receiveTransfer(
    noteId: string,
  ): Promise<{ note?: StockTransferNote; message?: string }> {
    if (USE_MOCK) {
      return { message: "Đã xác nhận nhận hàng và cập nhật tồn kho" };
    }

    const { data, message } = await requestJson<StockTransferNote>(
      SERVICE_URLS.INVENTORY,
      `/api/v1/inventories/transfers/${encodeURIComponent(noteId)}/receive`,
      { method: "POST" },
    );
    return { note: data, message };
  },

  async reportTransferShortage(
    noteId: string,
    payload: {
      shortageItems: StockTransferShortageLine[];
      shortageNote?: string;
    },
  ): Promise<{ note?: StockTransferNote; message?: string }> {
    if (USE_MOCK) {
      return { message: "Đã gửi báo thiếu hàng tới chi nhánh gửi" };
    }

    const { data, message } = await requestJson<StockTransferNote>(
      SERVICE_URLS.INVENTORY,
      `/api/v1/inventories/transfers/${encodeURIComponent(noteId)}/report-shortage`,
      {
        method: "POST",
        body: payload,
      },
    );
    return { note: data, message };
  },

  async getExpiryLots(params: {
    branchId: string;
    sku: string;
    status?: "ALL" | "EXPIRED" | "UPCOMING";
  }): Promise<ExpiryLot[]> {
    if (USE_MOCK) return [];
    const { data } = await requestJson<ExpiryLot[]>(
      SERVICE_URLS.INVENTORY,
      "/api/v1/inventories/expiry-lots",
      {
        params: {
          branchId: params.branchId,
          sku: params.sku,
          status: params.status ?? "EXPIRED",
        },
      },
    );
    return data;
  },

  async createExpiredDisposal(input: {
    branchId: string;
    sku: string;
    /** Không bắt buộc: bỏ trống thì server tự trừ các lô còn hàng, không để âm. */
    lotId?: string;
    quantity: number;
    note?: string;
    evidence: DisposalEvidenceInput[];
  }): Promise<{ code: string; message?: string }> {
    if (USE_MOCK) return { code: "HHH-MOCK" };
    const { data, message } = await requestJson<{ code: string }>(
      SERVICE_URLS.INVENTORY,
      "/api/v1/inventories/expired-disposals",
      { method: "POST", body: input },
    );
    return { code: data.code, message };
  },

  async getExpiredDisposals(params: {
    branchId?: string;
    limit?: number;
  }): Promise<ExpiredDisposal[]> {
    if (USE_MOCK) return [];
    const { data } = await requestJson<ExpiredDisposal[] | { items?: ExpiredDisposal[] }>(
      SERVICE_URLS.INVENTORY,
      "/api/v1/inventories/expired-disposals",
      { params: { branchId: params.branchId, limit: params.limit ?? 50 } },
    );
    return Array.isArray(data) ? data : (data?.items ?? []);
  },

  async getDisposalEvidence(disposalId: string): Promise<DisposalEvidence[]> {
    if (USE_MOCK) return [];
    const { data } = await requestJson<DisposalEvidence[]>(
      SERVICE_URLS.INVENTORY,
      `/api/v1/inventories/expired-disposals/${encodeURIComponent(disposalId)}/evidence`,
    );
    return data;
  },

  async getDisposalDrafts(): Promise<DisposalDraft[]> {
    if (USE_MOCK) return [];
    const { data } = await requestJson<DisposalDraft[]>(
      SERVICE_URLS.INVENTORY,
      "/api/v1/inventories/expired-disposal-drafts",
    );
    return data;
  },

  async saveDisposalDraft(
    draftId: string,
    input: { branchId: string; sku: string; quantity: number; note?: string },
  ): Promise<DisposalDraft> {
    if (USE_MOCK) {
      return {
        ...input,
        id: draftId,
        branchName: "",
        productName: "",
        unit: "",
        updatedAt: new Date().toISOString(),
      };
    }
    const { data } = await requestJson<DisposalDraft>(
      SERVICE_URLS.INVENTORY,
      `/api/v1/inventories/expired-disposal-drafts/${encodeURIComponent(draftId)}`,
      { method: "PUT", body: input },
    );
    return data;
  },

  async removeDisposalDraft(draftId: string): Promise<void> {
    if (USE_MOCK) return;
    await requestJson<null>(
      SERVICE_URLS.INVENTORY,
      `/api/v1/inventories/expired-disposal-drafts/${encodeURIComponent(draftId)}`,
      { method: "DELETE" },
    );
  },

  async cancelTransfer(
    noteId: string,
  ): Promise<{ note?: StockTransferNote; message?: string }> {
    if (USE_MOCK) {
      return { message: "Đã huỷ phiếu kho" };
    }

    const { data, message } = await requestJson<StockTransferNote>(
      SERVICE_URLS.INVENTORY,
      `/api/v1/inventories/transfers/${encodeURIComponent(noteId)}/cancel`,
      { method: "POST" },
    );
    return { note: data, message };
  },
};
