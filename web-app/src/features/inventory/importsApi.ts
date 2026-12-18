import { requestV1 } from '../../services/apiClient';

export interface Import {
  id: string;
  code: string;
  type: 'IMPORT';
  fromBranchId: string;
  fromBranchName: string;
  toBranchId: string;
  toBranchName: string;
  status: 'PENDING' | 'APPROVED' | 'RECEIVED' | 'CANCELLED';
  totalQuantity: number;
  itemsCount: number;
  createdByName: string;
  createdByUserId: string;
  createdAt: string;
}

export interface ImportDetail extends Import {
  items: Array<{
    sku: string;
    name: string;
    unit: string;
    quantity: number;
    receivedQuantity: number;
  }>;
}

export const listImports = async (
  branchId?: string,
  limit = 50,
  offset = 0
): Promise<Import[]> => {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (branchId) params.set('branchId', branchId);
  const res = await requestV1<Import[]>(`/api/v1/inventories/imports?${params}`);
  return res.data ?? [];
};

export const getImport = async (id: string): Promise<ImportDetail> => {
  const res = await requestV1<ImportDetail>(`/api/v1/inventories/imports/${encodeURIComponent(id)}`);
  return res.data;
};

export const createImport = async (
  branchId: string,
  items: Array<{ sku: string; quantity: number }>,
  note?: string
): Promise<Import> => {
  const res = await requestV1<Import>('/api/v1/inventories/imports', {
    method: 'POST',
    body: {
      branchId,
      items,
      note: note ?? null,
    },
  });
  return res.data;
};

export const confirmImport = async (id: string): Promise<Import> => {
  const res = await requestV1<Import>(`/api/v1/inventories/imports/${encodeURIComponent(id)}/confirm`, {
    method: 'POST',
  });
  return res.data;
};
