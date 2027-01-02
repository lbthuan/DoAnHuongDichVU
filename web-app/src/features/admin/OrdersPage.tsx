import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppLayout } from '../../components/AppLayout';
import { useAuth } from '../../context/AuthContext';
import { ApiClientError, generateIdempotencyKey } from '../../services/apiClient';
import type { PosOrder } from '../pos/types';
import {
  cancelAdminOrder,
  getOrderDetail,
  listAdminOrders,
  listStoreCashiers,
  type OrderStatusFilter,
  type StoreStaffOption,
} from './ordersApi';
import { listStores, type Store } from './storesApi';
import './admin.css';
import '../inventory/inventory.css';

const PAGE_SIZE = 15;
const MAX_RANGE_DAYS = 31;

const STATUS_LABELS: Record<PosOrder['status'], string> = {
  PENDING: 'Đang xử lý',
  COMPLETED: 'Hoàn tất',
  CANCELLED: 'Đã hủy',
};

const PAYMENT_LABELS: Record<string, string> = {
  CASH: 'Tiền mặt',
  QR: 'Quét QR',
  CARD: 'Thẻ',
  TRANSFER: 'Chuyển khoản',
};

const errorText = (err: unknown): string => {
  if (err instanceof ApiClientError) {
    const fieldMessage = err.fields ? Object.values(err.fields)[0] : null;
    return fieldMessage || err.message;
  }
  return err instanceof Error ? err.message : 'Có lỗi xảy ra.';
};

const formatMoney = (value: number | null | undefined): string =>
  value === null || value === undefined ? '—' : `${Math.round(value).toLocaleString('vi-VN')} đ`;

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

const daysBetween = (from: string, to: string): number => {
  const start = new Date(`${from}T00:00:00Z`).getTime();
  const end = new Date(`${to}T00:00:00Z`).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.round((end - start) / (24 * 60 * 60 * 1000));
};

export const OrdersPage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user?.role === 'ADMIN';

  const [stores, setStores] = useState<Store[]>([]);
  const [cashiers, setCashiers] = useState<StoreStaffOption[]>([]);

  const [storeId, setStoreId] = useState<string>('');
  const [status, setStatus] = useState<OrderStatusFilter>('');
  const [cashierId, setCashierId] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');

  const [orders, setOrders] = useState<PosOrder[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Chi tiết đơn hàng
  const [selectedOrder, setSelectedOrder] = useState<PosOrder | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Modal hủy đơn
  const [cancellingOrder, setCancellingOrder] = useState<PosOrder | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelSubmitting, setCancelSubmitting] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    listStores()
      .then((items) => setStores(items))
      .catch(() => setStores([]));
  }, [isAdmin]);

  useEffect(() => {
    const targetStore = isAdmin ? storeId || undefined : user?.storeId || undefined;
    listStoreCashiers(targetStore)
      .then((items) => {
        setCashiers(items);
        if (cashierId && !items.some((c) => c.id === cashierId)) {
          setCashierId('');
        }
      })
      .catch(() => setCashiers([]));
  }, [isAdmin, storeId, user?.storeId, cashierId]);

  const validateDates = useCallback((): string | null => {
    if (fromDate && toDate) {
      if (toDate < fromDate) {
        return 'Ngày kết thúc (toDate) phải lớn hơn hoặc bằng ngày bắt đầu (fromDate).';
      }
      if (daysBetween(fromDate, toDate) > MAX_RANGE_DAYS) {
        return `Khoảng thời gian tra cứu đơn hàng không được vượt quá ${MAX_RANGE_DAYS} ngày.`;
      }
    }
    return null;
  }, [fromDate, toDate]);

  const load = useCallback(
    async (targetPage: number) => {
      const dateErr = validateDates();
      if (dateErr) {
        setError(dateErr);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await listAdminOrders({
          storeId: isAdmin ? storeId || undefined : undefined,
          status,
          cashierId: cashierId || undefined,
          fromDate: fromDate || undefined,
          toDate: toDate || undefined,
          page: targetPage,
          size: PAGE_SIZE,
        });
        setOrders(res.items);
        setPage(res.page);
        setTotal(res.total);
      } catch (err) {
        setError(errorText(err));
      } finally {
        setLoading(false);
      }
    },
    [isAdmin, storeId, status, cashierId, fromDate, toDate, validateDates]
  );

  useEffect(() => {
    void load(1);
  }, [load]);

  const openDetail = async (orderId: string) => {
    setDetailLoading(true);
    setError(null);
    try {
      const detail = await getOrderDetail(orderId);
      setSelectedOrder(detail);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setDetailLoading(false);
    }
  };

  const openCancelModal = (order: PosOrder) => {
    setCancellingOrder(order);
    setCancelReason('');
    setCancelError(null);
  };

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancellingOrder) return;
    const trimmed = cancelReason.trim();
    if (!trimmed) {
      setCancelError('Vui lòng nhập lý do hủy đơn hàng.');
      return;
    }
    setCancelSubmitting(true);
    setCancelError(null);
    setNotice(null);
    try {
      const updated = await cancelAdminOrder(
        cancellingOrder.orderId,
        trimmed,
        generateIdempotencyKey('ord_cancel')
      );
      setNotice(`Đã hủy đơn ${updated.code} và hoàn tồn kho thành công.`);
      setCancellingOrder(null);
      setCancelReason('');
      if (selectedOrder?.orderId === updated.orderId) {
        setSelectedOrder(updated);
      }
      await load(page);
    } catch (err) {
      setCancelError(errorText(err));
    } finally {
      setCancelSubmitting(false);
    }
  };

  const storeNameOf = (id: string): string =>
    stores.find((s) => s.id === id)?.name ??
    (user?.storeId === id && user?.storeName ? user.storeName : id);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <AppLayout
      title="Quản lý Đơn hàng"
      subtitle="Tra cứu lịch sử đơn hàng theo chi nhánh, ngày (≤ 31 ngày), trạng thái, thu ngân; xem chi tiết, in hóa đơn và hủy đơn hoàn kho."
      actions={
        <button
          type="button"
          className="admin-btn primary"
          onClick={() => navigate('/pos')}
        >
          + Tạo đơn tại POS
        </button>
      }
    >
      {notice && <div className="admin-banner success">{notice}</div>}
      {error && <div className="admin-banner error">{error}</div>}

      <div className="admin-card">
        <h2>Bộ lọc tra cứu</h2>
        <div className="inventory-filters">
          {isAdmin && (
            <select
              value={storeId}
              onChange={(e) => setStoreId(e.target.value)}
              aria-label="Lọc theo chi nhánh"
            >
              <option value="">Tất cả chi nhánh</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}

          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as OrderStatusFilter)}
            aria-label="Lọc theo trạng thái"
          >
            <option value="">Tất cả trạng thái</option>
            <option value="COMPLETED">Hoàn tất (COMPLETED)</option>
            <option value="PENDING">Đang xử lý (PENDING)</option>
            <option value="CANCELLED">Đã hủy (CANCELLED)</option>
          </select>

          <select
            value={cashierId}
            onChange={(e) => setCashierId(e.target.value)}
            aria-label="Lọc theo thu ngân"
          >
            <option value="">Tất cả thu ngân</option>
            {cashiers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.role})
              </option>
            ))}
          </select>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <span>Từ:</span>
            <input
              type="date"
              value={fromDate}
              max={toDate || undefined}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </label>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <span>Đến:</span>
            <input
              type="date"
              value={toDate}
              min={fromDate || undefined}
              onChange={(e) => setToDate(e.target.value)}
            />
          </label>

          <button
            type="button"
            className="admin-btn primary"
            onClick={() => void load(1)}
            disabled={loading}
          >
            Lọc đơn
          </button>

          {(storeId || status || cashierId || fromDate || toDate) && (
            <button
              type="button"
              className="admin-btn"
              onClick={() => {
                setStoreId('');
                setStatus('');
                setCashierId('');
                setFromDate('');
                setToDate('');
              }}
            >
              Xóa lọc
            </button>
          )}
        </div>
        <div className="admin-muted">
          Khoảng ngày tìm kiếm tối đa {MAX_RANGE_DAYS} ngày (theo đặc tả UC-19).
        </div>
      </div>

      <div className="admin-card">
        <div className="admin-card-head">
          <h2>Danh sách đơn hàng ({total})</h2>
          <button
            type="button"
            className="admin-btn small"
            onClick={() => void load(page)}
            disabled={loading}
          >
            Làm mới
          </button>
        </div>

        {loading ? (
          <div className="admin-empty">Đang tải danh sách đơn hàng...</div>
        ) : orders.length === 0 ? (
          <div className="admin-empty">Không có đơn hàng nào phù hợp với bộ lọc.</div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Mã đơn</th>
                  <th>Thời gian</th>
                  {isAdmin && <th>Chi nhánh</th>}
                  <th>Thu ngân</th>
                  <th>Khách hàng</th>
                  <th>Thanh toán</th>
                  <th>Tổng tiền</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((ord) => (
                  <tr key={ord.orderId}>
                    <td>
                      <strong>{ord.code}</strong>
                      <div className="admin-muted">{ord.items.length} dòng hàng</div>
                    </td>
                    <td>{formatDateTime(ord.createdAt)}</td>
                    {isAdmin && <td>{storeNameOf(ord.storeId)}</td>}
                    <td>{ord.cashierName}</td>
                    <td>
                      {ord.customerName || 'Khách lẻ'}
                      {ord.customerPhone && (
                        <div className="admin-muted">{ord.customerPhone}</div>
                      )}
                    </td>
                    <td>{PAYMENT_LABELS[ord.paymentMethod] ?? ord.paymentMethod}</td>
                    <td>
                      <strong style={{ color: 'var(--brand)' }}>
                        {formatMoney(ord.totalAmount)}
                      </strong>
                      {ord.discountAmount > 0 && (
                        <div className="admin-muted">
                          Giảm {formatMoney(ord.discountAmount)}
                        </div>
                      )}
                    </td>
                    <td>
                      <span
                        className={`admin-badge ${
                          ord.status === 'COMPLETED'
                            ? ''
                            : ord.status === 'CANCELLED'
                              ? 'danger'
                              : 'warning'
                        }`}
                      >
                        {STATUS_LABELS[ord.status] ?? ord.status}
                      </span>
                    </td>
                    <td>
                      <div className="admin-actions">
                        <button
                          type="button"
                          className="admin-btn small"
                          onClick={() => void openDetail(ord.orderId)}
                          disabled={detailLoading}
                        >
                          Chi tiết
                        </button>
                        <button
                          type="button"
                          className="admin-btn small"
                          onClick={() =>
                            navigate(`/pos/receipt/${encodeURIComponent(ord.orderId)}`)
                          }
                        >
                          In HĐ
                        </button>
                        {ord.status !== 'CANCELLED' && (
                          <button
                            type="button"
                            className="admin-btn small danger"
                            onClick={() => openCancelModal(ord)}
                          >
                            Hủy đơn
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="inventory-pager">
          <span>
            Tổng {total} đơn · Trang {page}/{totalPages}
          </span>
          <div className="admin-actions">
            <button
              type="button"
              className="admin-btn small"
              disabled={loading || page <= 1}
              onClick={() => void load(page - 1)}
            >
              ← Trang trước
            </button>
            <button
              type="button"
              className="admin-btn small"
              disabled={loading || page >= totalPages}
              onClick={() => void load(page + 1)}
            >
              Trang sau →
            </button>
          </div>
        </div>
      </div>

      {/* Modal: Chi tiết đơn hàng */}
      {selectedOrder && (
        <div className="modal-backdrop" onClick={() => setSelectedOrder(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Chi tiết đơn hàng {selectedOrder.code}</h3>
              <button
                type="button"
                className="admin-btn small"
                onClick={() => setSelectedOrder(null)}
              >
                Đóng
              </button>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                gap: 10,
                marginBottom: 14,
                fontSize: 13.5,
              }}
            >
              <div>
                <div className="admin-muted">Chi nhánh</div>
                <strong>{storeNameOf(selectedOrder.storeId)}</strong>
              </div>
              <div>
                <div className="admin-muted">Thu ngân</div>
                <strong>{selectedOrder.cashierName}</strong>
              </div>
              <div>
                <div className="admin-muted">Khách hàng</div>
                <strong>
                  {selectedOrder.customerName || 'Khách lẻ'}
                  {selectedOrder.customerPhone ? ` (${selectedOrder.customerPhone})` : ''}
                </strong>
              </div>
              <div>
                <div className="admin-muted">Thời gian tạo</div>
                <strong>{formatDateTime(selectedOrder.createdAt)}</strong>
              </div>
              <div>
                <div className="admin-muted">Thanh toán</div>
                <strong>
                  {PAYMENT_LABELS[selectedOrder.paymentMethod] ?? selectedOrder.paymentMethod}
                </strong>
              </div>
              <div>
                <div className="admin-muted">Trạng thái</div>
                <span
                  className={`admin-badge ${
                    selectedOrder.status === 'COMPLETED'
                      ? ''
                      : selectedOrder.status === 'CANCELLED'
                        ? 'danger'
                        : 'warning'
                  }`}
                >
                  {STATUS_LABELS[selectedOrder.status]}
                </span>
              </div>
            </div>

            {selectedOrder.cancelReason && (
              <div className="admin-banner error">
                Lý do hủy đơn: <strong>{selectedOrder.cancelReason}</strong>
                {selectedOrder.cancelledAt
                  ? ` (${formatDateTime(selectedOrder.cancelledAt)})`
                  : ''}
              </div>
            )}

            <div className="admin-table-wrap" style={{ marginBottom: 14 }}>
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th>Tên sản phẩm</th>
                    <th>SL</th>
                    <th>Đơn giá</th>
                    <th>Thành tiền</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedOrder.items.map((item) => (
                    <tr key={item.itemId}>
                      <td>{item.sku}</td>
                      <td>{item.name}</td>
                      <td>{item.quantity}</td>
                      <td>{formatMoney(item.price)}</td>
                      <td>
                        <strong>{formatMoney(item.lineTotal)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-end',
                flexWrap: 'wrap',
                gap: 12,
              }}
            >
              <div className="admin-actions">
                <button
                  type="button"
                  className="admin-btn primary"
                  onClick={() =>
                    navigate(`/pos/receipt/${encodeURIComponent(selectedOrder.orderId)}`)
                  }
                >
                  In hóa đơn
                </button>
                {selectedOrder.status !== 'CANCELLED' && (
                  <button
                    type="button"
                    className="admin-btn danger"
                    onClick={() => openCancelModal(selectedOrder)}
                  >
                    Hủy đơn &amp; Hoàn kho
                  </button>
                )}
              </div>

              <div style={{ minWidth: 240, fontSize: 13.5 }}>
                <div className="summary-line">
                  <span>Tạm tính:</span>
                  <span>{formatMoney(selectedOrder.subtotal)}</span>
                </div>
                <div className="summary-line">
                  <span>
                    Giảm giá {selectedOrder.voucherCode ? `(${selectedOrder.voucherCode})` : ''}:
                  </span>
                  <span>−{formatMoney(selectedOrder.discountAmount)}</span>
                </div>
                <div className="summary-line">
                  <span>Điểm thưởng:</span>
                  <span>+{selectedOrder.pointsEarned} điểm</span>
                </div>
                <div className="summary-total" style={{ marginBottom: 0 }}>
                  <span>Tổng cộng:</span>
                  <span style={{ color: 'var(--brand)' }}>
                    {formatMoney(selectedOrder.totalAmount)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Hủy đơn hàng */}
      {cancellingOrder && (
        <div className="modal-backdrop" onClick={() => setCancellingOrder(null)}>
          <div
            className="modal-card"
            style={{ maxWidth: 460 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3>Hủy đơn {cancellingOrder.code}</h3>
            </div>
            <p className="admin-muted" style={{ marginTop: 0 }}>
              Đơn đã hoàn tất sẽ tự động hoàn lại tồn kho cho chi nhánh (Idempotency-Key bảo vệ
              chống bấm đúp).
            </p>
            {cancelError && <div className="admin-banner error">{cancelError}</div>}
            <form onSubmit={handleConfirmCancel}>
              <div className="admin-field">
                <label htmlFor="order-cancel-reason">Lý do hủy đơn (bắt buộc)</label>
                <textarea
                  id="order-cancel-reason"
                  rows={3}
                  maxLength={280}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="VD: Khách đổi ý trả hàng tại quầy"
                  disabled={cancelSubmitting}
                />
              </div>
              <div className="admin-actions" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
                <button
                  type="button"
                  className="admin-btn"
                  onClick={() => setCancellingOrder(null)}
                  disabled={cancelSubmitting}
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  className="admin-btn danger"
                  disabled={cancelSubmitting}
                >
                  {cancelSubmitting ? 'Đang hoàn kho...' : 'Xác nhận hủy đơn'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppLayout>
  );
};
