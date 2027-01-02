import { generateIdempotencyKey, requestV1 } from '../../services/apiClient';

export type TransferStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'RECEIVED'
  | 'SHORTAGE'
  | 'CANCELLED'
  | 'REJECTED';

export interface TransferItem {
  itemId: string;
  itemName: string;
  quantity: number;
  unit: string;
}

export interface TransferShortageLine {
  itemId: string;
  itemName: string;
  unit: string;
  expectedQuantity: number;
  missingQuantity: number;
  receivedQuantity: number;
}

export interface Transfer {
  id: string;
  code: string;
  type: 'TRANSFER' | 'IMPORT';
  status: TransferStatus;
  fromBranchId?: string;
  fromBranchName?: string;
  toBranchId: string;
  toBranchName?: string;
  createdAt: string;
  createdByName: string;
  handledByName?: string;
  note?: string;
  rejectReason?: string;
  shortageNote?: string;
  items: TransferItem[];
  shortageItems?: TransferShortageLine[];
}

export interface CreateTransferInput {
  code?: string;
  fromBranchId: string;
  toBranchId: string;
  items: Array<{ itemId: string; quantity: number }>;
  note?: string;
}

const buildTransferCode = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).toUpperCase().slice(2, 6);
  return `CK-${y}${m}${d}-${rand}`;
};

export const listTransfers = async (
  status?: TransferStatus | '',
  storeId?: string
): Promise<Transfer[]> => {
  const search = new URLSearchParams({ type: 'TRANSFER' });
  if (status) search.set('status', status);
  if (storeId) search.set('storeId', storeId);
  const res = await requestV1<Transfer[]>(`/api/v1/inventories/transfers?${search.toString()}`);
  return (res.data ?? []).filter((t) => t.type === 'TRANSFER');
};

export const createTransfer = async (
  input: CreateTransferInput,
  idempotencyKey = generateIdempotencyKey('trf_create')
): Promise<Transfer> => {
  const code = input.code?.trim() || buildTransferCode();
  const res = await requestV1<Transfer>('/api/v1/inventories/transfers', {
    method: 'POST',
    idempotencyKey,
    body: {
      type: 'TRANSFER',
      code,
      fromBranchId: input.fromBranchId,
      toBranchId: input.toBranchId,
      items: input.items,
      note: input.note?.trim() || null,
    },
  });
  return res.data;
};

export const approveTransfer = async (
  id: string,
  idempotencyKey = generateIdempotencyKey('trf_approve')
): Promise<Transfer> => {
  const res = await requestV1<Transfer>(
    `/api/v1/inventories/transfers/${encodeURIComponent(id)}/approve`,
    { method: 'POST', idempotencyKey }
  );
  return res.data;
};

export const rejectTransfer = async (
  id: string,
  reason: string,
  idempotencyKey = generateIdempotencyKey('trf_reject')
): Promise<Transfer> => {
  const res = await requestV1<Transfer>(
    `/api/v1/inventories/transfers/${encodeURIComponent(id)}/reject`,
    { method: 'POST', body: { reason }, idempotencyKey }
  );
  return res.data;
};

/** Xác nhận nhận hàng: chỉ phiếu APPROVED, chi nhánh nhận hoặc Admin. */
export const receiveTransfer = async (
  id: string,
  idempotencyKey = generateIdempotencyKey('trf_receive')
): Promise<Transfer> => {
  const res = await requestV1<Transfer>(
    `/api/v1/inventories/transfers/${encodeURIComponent(id)}/receive`,
    { method: 'POST', idempotencyKey }
  );
  return res.data;
};

export const reportTransferShortage = async (
  id: string,
  shortageItems: Array<{ itemId: string; missingQuantity: number }>,
  shortageNote?: string,
  idempotencyKey = generateIdempotencyKey('trf_shortage')
): Promise<Transfer> => {
  const res = await requestV1<Transfer>(
    `/api/v1/inventories/transfers/${encodeURIComponent(id)}/report-shortage`,
    {
      method: 'POST',
      idempotencyKey,
      body: {
        shortageItems,
        shortageNote: shortageNote?.trim() || null,
      },
    }
  );
  return res.data;
};

export const cancelTransfer = async (
  id: string,
  idempotencyKey = generateIdempotencyKey('trf_cancel')
): Promise<Transfer> => {
  const res = await requestV1<Transfer>(
    `/api/v1/inventories/transfers/${encodeURIComponent(id)}/cancel`,
    { method: 'POST', idempotencyKey }
  );
  return res.data;
};
