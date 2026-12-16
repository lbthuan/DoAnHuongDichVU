import { requestV1 } from '../../services/apiClient';

export type AuditStatus = 'DRAFT' | 'COUNTED' | 'CLOSED' | 'CANCELLED';

export interface AuditItem {
  sku: string;
  productName: string;
  unit: string;
  systemQuantity: number;
  countedQuantity: number | null;
  difference: number | null;
}

export interface AuditAdjustment {
  sku: string;
  productName: string;
  unit: string;
  systemQuantity: number;
  countedQuantity: number;
  difference: number;
}

export interface Audit {
  id: string;
  branchId: string;
  branchName?: string | null;
  status: AuditStatus;
  note?: string | null;
  createdByName: string;
  createdAt: string;
  closedByName?: string | null;
  closedAt?: string | null;
  itemCount: number;
  countedItemCount: number;
  items?: AuditItem[];
  adjustments?: AuditAdjustment[];
}

export interface InventoryOption {
  sku: string;
  name: string;
  unit: string;
  quantity: number;
}

export const listAudits = async (params: {
  status?: AuditStatus | '';
  storeId?: string;
} = {}): Promise<Audit[]> => {
  const search = new URLSearchParams();
  if (params.status) search.set('status', params.status);
  if (params.storeId) search.set('storeId', params.storeId);
  const qs = search.toString() ? `?${search.toString()}` : '';
  const res = await requestV1<Audit[]>(`/api/v1/inventories/audits${qs}`);
  return res.data ?? [];
};

export const getAudit = async (id: string): Promise<Audit> => {
  const res = await requestV1<Audit>(`/api/v1/inventories/audits/${encodeURIComponent(id)}`);
  return res.data;
};

export const createAudit = async (body: {
  storeId?: string;
  note?: string;
  items?: string[];
}): Promise<Audit> => {
  const res = await requestV1<Audit>('/api/v1/inventories/audits', {
    method: 'POST',
    body,
  });
  return res.data;
};

export const updateAuditCounts = async (
  id: string,
  items: { sku: string; countedQuantity: number }[]
): Promise<Audit> => {
  const res = await requestV1<Audit>(
    `/api/v1/inventories/audits/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: { items } }
  );
  return res.data;
};

export const closeAudit = async (id: string): Promise<Audit> => {
  const res = await requestV1<Audit>(
    `/api/v1/inventories/audits/${encodeURIComponent(id)}/close`,
    { method: 'POST' }
  );
  return res.data;
};

export const cancelAudit = async (id: string): Promise<Audit> => {
  const res = await requestV1<Audit>(
    `/api/v1/inventories/audits/${encodeURIComponent(id)}/cancel`,
    { method: 'POST' }
  );
  return res.data;
};

/** Danh sách mặt hàng trong kho một chi nhánh để chọn khi tạo phiếu. */
export const listStoreInventory = async (storeId?: string): Promise<InventoryOption[]> => {
  const search = new URLSearchParams({ size: '100' });
  if (storeId) search.set('storeId', storeId);
  const res = await requestV1<InventoryOption[]>(`/api/v1/inventories?${search.toString()}`);
  return res.data ?? [];
};
