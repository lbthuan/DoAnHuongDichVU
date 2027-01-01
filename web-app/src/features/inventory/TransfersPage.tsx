import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError } from '../../services/apiClient';
import { useAuth } from '../../context/AuthContext';
import {
  approveTransfer,
  listTransfers,
  receiveTransfer,
  rejectTransfer,
  type Transfer,
  type TransferStatus,
} from './transfersApi';
import '../admin/admin.css';
import './inventory.css';

const STATUS_LABELS: Record<TransferStatus, string> = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  RECEIVED: 'Đã nhận',
  SHORTAGE: 'Báo thiếu',
  CANCELLED: 'Đã huỷ',
  REJECTED: 'Bị từ chối',
};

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

export const TransfersPage: React.FC = () => {
  const { user, logout } = useAuth();
  const canReceive = (transfer: Transfer): boolean => {
    if (transfer.status !== 'APPROVED') return false;
    if (user?.role === 'ADMIN') return true;
    return !!user?.storeId && user.storeId === transfer.toBranchId;
  };
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [statusFilter, setStatusFilter] = useState<TransferStatus | ''>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [processingId, setProcessingId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<Transfer | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);

  const load = useCallback(async (status: TransferStatus | '') => {
    setLoading(true);
    setError(null);
    try {
      const items = await listTransfers(status);
      setTransfers(items);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(statusFilter);
  }, [load, statusFilter]);

  const handleApprove = async (transfer: Transfer) => {
    setNotice(null);
    setError(null);
    const ok = window.confirm(
      `Duyệt phiếu ${transfer.code}? Hàng sẽ bị trừ khỏi kho chi nhánh gửi.`
    );
    if (!ok) return;

    setProcessingId(transfer.id);
    try {
      await approveTransfer(transfer.id);
      setNotice(`Đã duyệt phiếu ${transfer.code}.`);
      if (rejecting?.id === transfer.id) {
        setRejecting(null);
        setRejectReason('');
      }
      await load(statusFilter);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setProcessingId(null);
    }
  };

  const handleReceive = async (transfer: Transfer) => {
    setNotice(null);
    setError(null);
    const ok = window.confirm(
      `Xác nhận nhận hàng cho phiếu ${transfer.code}? Hàng sẽ được cộng vào kho chi nhánh nhận.`
    );
    if (!ok) return;

    setProcessingId(transfer.id);
    try {
      await receiveTransfer(transfer.id);
      setNotice(`Đã nhận hàng cho phiếu ${transfer.code}.`);
      await load(statusFilter);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setProcessingId(null);
    }
  };

  const openReject = (transfer: Transfer) => {
    setNotice(null);
    setError(null);
    setRejectError(null);
    setRejectReason('');
    setRejecting(transfer);
  };

  const closeReject = () => {
    setRejecting(null);
    setRejectReason('');
    setRejectError(null);
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejecting) return;
    const reason = rejectReason.trim();
    if (!reason) {
      setRejectError('Vui lòng nhập lý do từ chối.');
      return;
    }
    setRejectError(null);
    setError(null);
    setProcessingId(rejecting.id);
    try {
      await rejectTransfer(rejecting.id, reason);
      setNotice(`Đã từ chối phiếu ${rejecting.code}.`);
      closeReject();
      await load(statusFilter);
    } catch (err) {
      setRejectError(errorText(err));
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <div className="admin-shell">
      <div className="admin-container">
        <div className="admin-topbar">
          <div>
            <h1>Chuyển kho</h1>
            <p>Duyệt, từ chối hoặc xác nhận nhận hàng cho phiếu chuyển kho giữa các chi nhánh.</p>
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
            <Link className="admin-link" to="/admin/reports">
              Báo cáo
            </Link>
            <Link className="admin-link" to="/catalog-inventory/alerts">
              Cảnh báo tồn
            </Link>
            <Link className="admin-link" to="/catalog-inventory/audits">
              Kiểm kê
            </Link>
            <Link className="admin-link" to="/admin/invoice-logs">
              Log hoá đơn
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

        {notice && <div className="admin-banner success">{notice}</div>}
        {error && <div className="admin-banner error">{error}</div>}

        {rejecting && (
          <div className="admin-card">
            <h2>Từ chối phiếu {rejecting.code}</h2>
            {rejectError && <div className="admin-banner error">{rejectError}</div>}
            <form className="admin-form" onSubmit={handleRejectSubmit}>
              <div className="admin-field">
                <label htmlFor="reject-reason">Lý do từ chối (bắt buộc)</label>
                <textarea
                  id="reject-reason"
                  value={rejectReason}
                  maxLength={300}
                  rows={3}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="VD: Hết hàng, không đủ giao"
                  disabled={processingId === rejecting.id}
                />
              </div>
              <div className="admin-actions">
                <button
                  className="admin-btn danger"
                  type="submit"
                  disabled={processingId === rejecting.id}
                >
                  {processingId === rejecting.id ? 'Đang gửi...' : 'Xác nhận từ chối'}
                </button>
                <button
                  className="admin-btn"
                  type="button"
                  onClick={closeReject}
                  disabled={processingId === rejecting.id}
                >
                  Hủy
                </button>
              </div>
            </form>
          </div>
        )}

        <div className="admin-card">
          <h2>Danh sách phiếu chuyển kho</h2>

          <div className="inventory-filters">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as TransferStatus | '')}
              aria-label="Lọc theo trạng thái"
            >
              <option value="">Tất cả trạng thái</option>
              <option value="PENDING">Chờ duyệt</option>
              <option value="APPROVED">Đã duyệt</option>
              <option value="RECEIVED">Đã nhận</option>
              <option value="SHORTAGE">Báo thiếu</option>
              <option value="REJECTED">Bị từ chối</option>
              <option value="CANCELLED">Đã huỷ</option>
            </select>
          </div>

          {loading ? (
            <div className="admin-empty">Đang tải danh sách...</div>
          ) : transfers.length === 0 ? (
            <div className="admin-empty">Không có phiếu chuyển kho nào.</div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Mã phiếu</th>
                    <th>Từ → Đến</th>
                    <th>Ngày tạo</th>
                    <th>Mặt hàng</th>
                    <th>Trạng thái</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {transfers.map((transfer) => (
                    <tr key={transfer.id}>
                      <td>{transfer.code}</td>
                      <td>
                        {transfer.fromBranchName ?? transfer.fromBranchId ?? '—'} →{' '}
                        {transfer.toBranchName ?? transfer.toBranchId}
                      </td>
                      <td>{formatDateTime(transfer.createdAt)}</td>
                      <td>
                        {transfer.items.map((item) => (
                          <div key={item.itemId} style={{ fontSize: 12 }}>
                            {item.itemName}: {item.quantity} {item.unit}
                          </div>
                        ))}
                      </td>
                      <td>
                        <span
                          className={
                            transfer.status === 'PENDING'
                              ? 'admin-badge'
                              : transfer.status === 'APPROVED'
                                ? 'admin-badge'
                                : 'admin-badge inactive'
                          }
                        >
                          {STATUS_LABELS[transfer.status] ?? transfer.status}
                        </span>
                        {transfer.handledByName && (
                          <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                            {transfer.handledByName}
                          </div>
                        )}
                        {transfer.rejectReason && (
                          <div style={{ fontSize: 11, color: '#fca5a5' }}>
                            Lý do: {transfer.rejectReason}
                          </div>
                        )}
                      </td>
                      <td>
                        {transfer.status === 'PENDING' ? (
                          <div className="admin-actions">
                            <button
                              className="admin-btn small primary"
                              type="button"
                              onClick={() => handleApprove(transfer)}
                              disabled={processingId === transfer.id}
                            >
                              {processingId === transfer.id ? 'Đang xử lý...' : 'Duyệt'}
                            </button>
                            <button
                              className="admin-btn small danger"
                              type="button"
                              onClick={() => openReject(transfer)}
                              disabled={processingId === transfer.id}
                            >
                              Từ chối
                            </button>
                          </div>
                        ) : canReceive(transfer) ? (
                          <div className="admin-actions">
                            <button
                              className="admin-btn small primary"
                              type="button"
                              onClick={() => handleReceive(transfer)}
                              disabled={processingId === transfer.id}
                            >
                              {processingId === transfer.id ? 'Đang xử lý...' : 'Nhận hàng'}
                            </button>
                          </div>
                        ) : (
                          <span style={{ color: 'var(--muted)', fontSize: 12 }}>—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
