import React, { useCallback, useEffect, useState } from 'react';
import { AppLayout } from '../../components/AppLayout';
import { ApiClientError } from '../../services/apiClient';
import {
  getInvoiceLog,
  listInvoiceLogs,
  type InvoiceLog,
  type InvoiceLogDetail,
  type InvoiceLogStatus,
} from './invoiceLogsApi';
import './admin.css';
import '../inventory/inventory.css';

const PAGE_SIZE = 20;

const errorText = (err: unknown): string => {
  if (err instanceof ApiClientError) {
    const fieldMessage = err.fields ? Object.values(err.fields)[0] : null;
    return fieldMessage || err.message;
  }
  return err instanceof Error ? err.message : 'Có lỗi xảy ra.';
};

const formatDateTime = (iso: string | null | undefined): string => {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const formatMoney = (value: number | null | undefined): string =>
  value === null || value === undefined ? '—' : `${value.toLocaleString('vi-VN')} đ`;

export const InvoiceLogsPage: React.FC = () => {
  const [statusFilter, setStatusFilter] = useState<InvoiceLogStatus | ''>('');
  const [page, setPage] = useState(1);

  const [logs, setLogs] = useState<InvoiceLog[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<InvoiceLogDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const load = useCallback(
    async (nextPage: number) => {
      setLoading(true);
      setLoadError(null);
      try {
        const result = await listInvoiceLogs({
          status: statusFilter,
          page: nextPage,
          size: PAGE_SIZE,
        });
        setLogs(result.items);
        setTotal(result.total);
        setPage(result.page);
        setTotalPages(result.totalPages);
      } catch (err) {
        setLoadError(errorText(err));
      } finally {
        setLoading(false);
      }
    },
    [statusFilter]
  );

  useEffect(() => {
    void load(1);
  }, [load]);

  const closeDetail = () => {
    setDetailId(null);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(false);
  };

  const showDetail = async (log: InvoiceLog) => {
    if (detailId === log.id) {
      closeDetail();
      return;
    }
    setDetailId(log.id);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      setDetail(await getInvoiceLog(log.id));
    } catch (err) {
      setDetailError(errorText(err));
    } finally {
      setDetailLoading(false);
    }
  };

  return (
    <AppLayout
      title="Log đồng bộ Hóa đơn điện tử (SOAP)"
      subtitle="Theo dõi lịch sử đồng bộ XML hoá đơn (SYNCED / FAILED) để đối soát."
    >
      {loadError && <div className="admin-banner error">{loadError}</div>}

      {detailId && (
        <div className="admin-card">
          <div className="admin-card-head">
            <h2>Chi tiết log {detailId}</h2>
            <button type="button" className="admin-btn small" onClick={closeDetail}>
              Đóng
            </button>
          </div>
          {detailError && <div className="admin-banner error">{detailError}</div>}
          {detailLoading ? (
            <div className="admin-empty">Đang tải chi tiết...</div>
          ) : detail ? (
            <>
              {detail.errorMessage && (
                <div className="admin-banner error">{detail.errorMessage}</div>
              )}
              <h3>XML gửi (InvoiceRequest)</h3>
              <pre className="invoice-xml">{detail.requestXml ?? '—'}</pre>
              <h3>XML nhận (InvoiceResponse)</h3>
              <pre className="invoice-xml">
                {detail.responseXml ?? '(không có — lỗi đồng bộ)'}
              </pre>
            </>
          ) : null}
        </div>
      )}

      <div className="admin-card">
        <div className="admin-card-head">
          <h2>Danh sách log ({total})</h2>
          <button
            type="button"
            className="admin-btn small"
            onClick={() => void load(page)}
            disabled={loading}
          >
            Làm mới
          </button>
        </div>

        <div className="inventory-filters">
          <select
            value={statusFilter}
            onChange={(e) => {
              closeDetail();
              setStatusFilter(e.target.value as InvoiceLogStatus | '');
            }}
            aria-label="Lọc theo trạng thái"
          >
            <option value="">Tất cả trạng thái</option>
            <option value="SYNCED">SYNCED</option>
            <option value="FAILED">FAILED</option>
          </select>
        </div>

        {loading ? (
          <div className="admin-empty">Đang tải danh sách...</div>
        ) : logs.length === 0 ? (
          <div className="admin-empty">Chưa có log đồng bộ nào.</div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Thời gian</th>
                  <th>Trạng thái</th>
                  <th>Mã hoá đơn</th>
                  <th>Mã đơn</th>
                  <th>Mã số thuế</th>
                  <th>Tổng tiền</th>
                  <th>Số mặt hàng</th>
                  <th>Thử lại</th>
                  <th>Lỗi</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td>{formatDateTime(log.createdAt)}</td>
                    <td>
                      <span
                        className={
                          log.status === 'SYNCED' ? 'admin-badge' : 'admin-badge danger'
                        }
                      >
                        {log.status}
                      </span>
                    </td>
                    <td>{log.invoiceId ?? '—'}</td>
                    <td>
                      <strong>{log.orderId}</strong>
                    </td>
                    <td>{log.taxCode ?? '—'}</td>
                    <td>{formatMoney(log.totalAmount)}</td>
                    <td>{log.itemCount}</td>
                    <td>{log.retryCount}</td>
                    <td>{log.errorMessage ?? '—'}</td>
                    <td>
                      <button
                        className="admin-btn small"
                        type="button"
                        onClick={() => void showDetail(log)}
                      >
                        {detailId === log.id ? 'Ẩn' : 'Xem XML'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="inventory-pager">
          <span>
            Tổng {total} log · Trang {page}/{totalPages}
          </span>
          <div className="admin-actions">
            <button
              className="admin-btn small"
              type="button"
              onClick={() => void load(page - 1)}
              disabled={loading || page <= 1}
            >
              ← Trang trước
            </button>
            <button
              className="admin-btn small"
              type="button"
              onClick={() => void load(page + 1)}
              disabled={loading || page >= totalPages}
            >
              Trang sau →
            </button>
          </div>
        </div>
      </div>
    </AppLayout>
  );
};
