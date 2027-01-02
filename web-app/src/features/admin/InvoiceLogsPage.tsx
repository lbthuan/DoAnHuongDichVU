import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError } from '../../services/apiClient';
import { useAuth } from '../../context/AuthContext';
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
  value === null || value === undefined ? '—' : value.toLocaleString('vi-VN');

export const InvoiceLogsPage: React.FC = () => {
  const { logout } = useAuth();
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

  const load = useCallback(async (nextPage: number) => {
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
  }, [statusFilter]);

  useEffect(() => {
    load(1);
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
    <div className="admin-shell">
      <div className="admin-container">
        <div className="admin-topbar">
          <div>
            <h1>Log đồng bộ hoá đơn điện tử</h1>
            <p>Lịch sử gọi SOAP hoá đơn (SYNCED / FAILED) để đối soát.</p>
          </div>
          <nav className="admin-nav">
            <Link className="admin-link" to="/admin/stores">
              Chi nhánh
            </Link>
            <Link className="admin-link" to="/catalog-inventory/products">
              Sản phẩm
            </Link>
            <Link className="admin-link" to="/catalog-inventory/categories">
              Danh mục
            </Link>
            <Link className="admin-link" to="/admin/promotions">
              Khuyến mãi
            </Link>
            <Link className="admin-link" to="/admin/reports">
              Báo cáo
            </Link>
            <Link className="admin-link" to="/catalog-inventory/transfers">
              Chuyển kho
            </Link>
            <Link className="admin-link" to="/catalog-inventory/alerts">
              Cảnh báo tồn
            </Link>
            <Link className="admin-link" to="/catalog-inventory/audits">
              Kiểm kê
            </Link>
            <Link className="admin-link" to="/admin/users">
              Người dùng
            </Link>
            <Link className="admin-link" to="/notifications">
              Thông báo
            </Link>
            <Link className="admin-link" to="/pos">
              ← Về quầy bán hàng
            </Link>
            <button type="button" className="admin-link" onClick={() => void logout()}>
              Đăng xuất
            </button>
          </nav>
        </div>

        {loadError && <div className="admin-banner error">{loadError}</div>}

        {detailId && (
          <div className="admin-card">
            <div className="admin-topbar" style={{ marginBottom: 12 }}>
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
          <h2>Danh sách log ({total})</h2>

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
                            log.status === 'SYNCED'
                              ? 'admin-badge'
                              : 'admin-badge inactive'
                          }
                        >
                          {log.status}
                        </span>
                      </td>
                      <td>{log.invoiceId ?? '—'}</td>
                      <td>{log.orderId}</td>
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
                onClick={() => load(page - 1)}
                disabled={loading || page <= 1}
              >
                ← Trang trước
              </button>
              <button
                className="admin-btn small"
                type="button"
                onClick={() => load(page + 1)}
                disabled={loading || page >= totalPages}
              >
                Trang sau →
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
