import { requestV1 } from '../../services/apiClient';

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
  items: TransferItem[];
}

export const listTransfers = async (status?: TransferStatus | ''): Promise<Transfer[]> => {
  const search = new URLSearchParams();
  if (status) search.set('status', status);
  const qs = search.toString() ? `?${search.toString()}` : '';
  const res = await requestV1<Transfer[]>(`/api/v1/inventories/transfers${qs}`);
  return res.data ?? [];
};

export const approveTransfer = async (id: string): Promise<Transfer> => {
  const res = await requestV1<Transfer>(
    `/api/v1/inventories/transfers/${encodeURIComponent(id)}/approve`,
    { method: 'POST' }
  );
  return res.data;
};

export const rejectTransfer = async (id: string, reason: string): Promise<Transfer> => {
  const res = await requestV1<Transfer>(
    `/api/v1/inventories/transfers/${encodeURIComponent(id)}/reject`,
    { method: 'POST', body: { reason } }
  );
  return res.data;
};

/** Xác nhận nhận hàng: chỉ phiếu APPROVED, chi nhánh nhận hoặc Admin. */
export const receiveTransfer = async (id: string): Promise<Transfer> => {
  const res = await requestV1<Transfer>(
    `/api/v1/inventories/transfers/${encodeURIComponent(id)}/receive`,
    { method: 'POST' }
  );
  return res.data;
};
