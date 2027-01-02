import { requestV1 } from '../../services/apiClient';

export interface ExpiryLot {
  id: string;
  branchId: string;
  sku: string;
  productName: string;
  unit: string;
  branchName: string;
  sourceTransferId: string | null;
  sourceReceiptCode: string | null;
  remainingQuantity: number;
  expiryDate: string | null;
}

export interface ExpiredDisposal {
  id: string;
  code: string;
  branchId: string;
  branchName: string;
  lotId: string | null;
  sku: string;
  productName: string;
  quantity: number;
  unit: string;
  expiryDate: string | null;
  note: string | null;
  createdByName: string;
  createdByUserId: string;
  evidenceCount: number;
  createdAt: string;
}

export interface DisposalEvidenceFile {
  id: string;
  fileName: string;
  mimeType: string;
  dataBase64: string;
  createdAt?: string;
}

export interface ExpiredDisposalCreateInput {
  branchId: string;
  sku: string;
  lotId?: string;
  quantity: number;
  evidence: Array<{
    mimeType: string;
    dataBase64: string;
    fileName?: string;
  }>;
  note?: string;
}

export const listExpiryLots = async (
  branchId?: string,
  sku?: string,
  status: 'ALL' | 'EXPIRED' | 'UPCOMING' = 'ALL'
): Promise<ExpiryLot[]> => {
  const params = new URLSearchParams({ status });
  if (branchId) params.set('branchId', branchId);
  if (sku) params.set('sku', sku);
  const res = await requestV1<ExpiryLot[] | { items?: ExpiryLot[] }>(
    `/api/v1/inventories/expiry-lots?${params}`
  );
  if (Array.isArray(res.data)) return res.data;
  return Array.isArray(res.data?.items) ? res.data.items : [];
};

export const listExpiredDisposals = async (
  branchId?: string,
  limit = 50,
  offset = 0
): Promise<ExpiredDisposal[]> => {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (branchId) params.set('branchId', branchId);
  const res = await requestV1<ExpiredDisposal[] | { items?: ExpiredDisposal[] }>(
    `/api/v1/inventories/expired-disposals?${params}`
  );
  if (Array.isArray(res.data)) return res.data;
  return Array.isArray(res.data?.items) ? res.data.items : [];
};

export const createExpiredDisposal = async (
  input: ExpiredDisposalCreateInput
): Promise<ExpiredDisposal> => {
  const res = await requestV1<ExpiredDisposal>('/api/v1/inventories/expired-disposals', {
    method: 'POST',
    body: input,
  });
  return res.data;
};

export const getDisposalEvidence = async (
  disposalId: string
): Promise<DisposalEvidenceFile[]> => {
  const res = await requestV1<DisposalEvidenceFile[]>(
    `/api/v1/inventories/expired-disposals/${encodeURIComponent(disposalId)}/evidence`
  );
  return res.data ?? [];
};
