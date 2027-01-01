import { requestV1 } from '../../services/apiClient';

export type InvoiceLogStatus = 'SYNCED' | 'FAILED';

export interface InvoiceLog {
  id: string;
  idempotencyKey: string;
  orderId: string;
  traceId: string;
  status: InvoiceLogStatus;
  invoiceId: string | null;
  taxCode: string | null;
  totalAmount: number;
  itemCount: number;
  errorMessage: string | null;
  retryCount: number;
  createdAt: string;
}

export interface InvoiceLogDetail extends InvoiceLog {
  requestXml: string | null;
  responseXml: string | null;
}

export interface InvoiceLogQuery {
  status?: InvoiceLogStatus | '';
  page?: number;
  size?: number;
}

export interface InvoiceLogPaged {
  items: InvoiceLog[];
  page: number;
  size: number;
  total: number;
  totalPages: number;
}

export const listInvoiceLogs = async (
  query: InvoiceLogQuery = {}
): Promise<InvoiceLogPaged> => {
  const search = new URLSearchParams();
  if (query.status) search.set('status', query.status);
  if (query.page) search.set('page', String(query.page));
  if (query.size) search.set('size', String(query.size));
  const qs = search.toString();

  const res = await requestV1<InvoiceLog[]>(
    `/api/v1/integrations/invoices/logs${qs ? `?${qs}` : ''}`
  );
  const meta = res.meta as
    | { page?: number; size?: number; total?: number; totalPages?: number }
    | undefined;
  const size = meta?.size ?? query.size ?? 20;
  const total = meta?.total ?? res.data?.length ?? 0;

  return {
    items: res.data ?? [],
    page: meta?.page ?? query.page ?? 1,
    size,
    total,
    totalPages: meta?.totalPages ?? Math.max(1, Math.ceil(total / size)),
  };
};

export const getInvoiceLog = async (id: string): Promise<InvoiceLogDetail> => {
  const res = await requestV1<InvoiceLogDetail>(
    `/api/v1/integrations/invoices/logs/${encodeURIComponent(id)}`
  );
  return res.data;
};
