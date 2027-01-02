import { generateIdempotencyKey, requestV1 } from '../../services/apiClient';

export interface ImportItemRow {
  itemId?: string;
  sku?: string;
  itemName?: string;
  name?: string;
  unit: string;
  quantity: number;
  receivedQuantity?: number;
  importPrice?: number | null;
  unitCost?: number | null;
  expiryDate?: string | null;
}

export interface ImportRecord {
  id: string;
  code: string;
  type: 'IMPORT';
  fromBranchId?: string | null;
  fromBranchName?: string | null;
  toBranchId: string;
  toBranchName?: string | null;
  status: 'PENDING' | 'APPROVED' | 'RECEIVED' | 'CANCELLED';
  totalQuantity?: number;
  itemsCount?: number;
  createdByName: string;
  createdAt: string;
  note?: string | null;
  items?: ImportItemRow[];
}

export interface CreateImportLineInput {
  sku: string;
  quantity: number;
  unitCost: number;
  expiryDate?: string | null;
}

export interface CreateImportInput {
  branchId: string;
  code?: string;
  lines: CreateImportLineInput[];
  note?: string;
}

const buildImportCode = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).toUpperCase().slice(2, 6);
  return `PN-${y}${m}${d}-${rand}`;
};

export const listImports = async (branchId?: string): Promise<ImportRecord[]> => {
  const params = new URLSearchParams();
  if (branchId) params.set('storeId', branchId);
  const qs = params.toString() ? `?${params.toString()}` : '';
  const res = await requestV1<ImportRecord[]>(`/api/v1/inventories/imports${qs}`);
  return res.data ?? [];
};

export const getImport = async (id: string): Promise<ImportRecord> => {
  const res = await requestV1<ImportRecord>(
    `/api/v1/inventories/imports/${encodeURIComponent(id)}`
  );
  return res.data;
};

/**
 * Tạo phiếu nhập kho nhiều dòng kèm Idempotency-Key.
 * Gửi đồng thời cả `lines` (importPrice — tương thích backend hiện tại) và `items` (unitCost — tương thích contract Phần 1).
 */
export const createImport = async (
  input: CreateImportInput,
  idempotencyKey = generateIdempotencyKey('imp')
): Promise<ImportRecord> => {
  const code = input.code?.trim() || buildImportCode();
  const normalizedLines = input.lines.map((line) => ({
    sku: line.sku,
    productId: line.sku,
    quantity: Math.round(line.quantity),
    importPrice: Math.round(line.unitCost),
    unitCost: Math.round(line.unitCost),
    ...(line.expiryDate ? { expiryDate: line.expiryDate } : {}),
  }));

  const res = await requestV1<ImportRecord>('/api/v1/inventories/imports', {
    method: 'POST',
    idempotencyKey,
    body: {
      code,
      branchId: input.branchId,
      storeId: input.branchId,
      lines: normalizedLines,
      items: normalizedLines,
      note: input.note?.trim() || null,
    },
  });
  return res.data;
};

export const confirmImport = async (
  id: string,
  idempotencyKey = generateIdempotencyKey('imp_confirm')
): Promise<ImportRecord> => {
  const res = await requestV1<ImportRecord>(
    `/api/v1/inventories/imports/${encodeURIComponent(id)}/confirm`,
    {
      method: 'POST',
      idempotencyKey,
    }
  );
  return res.data;
};
