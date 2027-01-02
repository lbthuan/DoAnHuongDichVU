import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppLayout } from '../../components/AppLayout';
import { useAuth } from '../../context/AuthContext';
import { ApiClientError, generateIdempotencyKey } from '../../services/apiClient';
import { listStores, type Store } from '../admin/storesApi';
import type { StoreInventoryItem } from '../pos/types';
import { listBranchInventories } from './inventoriesApi';
import {
  approveTransfer,
  cancelTransfer,
  createTransfer,
  listTransfers,
  receiveTransfer,
  rejectTransfer,
  reportTransferShortage,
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

type DirectionFilter = '' | 'OUTGOING' | 'INCOMING';

interface TransferLineRow {
  rowKey: string;
  itemId: string;
  quantity: string;
}

const makeRow = (): TransferLineRow => ({
  rowKey: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  itemId: '',
  quantity: '1',
});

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
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  const [stores, setStores] = useState<Store[]>([]);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [statusFilter, setStatusFilter] = useState<TransferStatus | ''>('');
  const [storeFilter, setStoreFilter] = useState<string>('');
  const [directionFilter, setDirectionFilter] = useState<DirectionFilter>('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);

  // Form lập phiếu chuyển kho mới
  const [showCreate, setShowCreate] = useState(false);
  const [fromBranchId, setFromBranchId] = useState<string>(user?.storeId ?? '');
  const [toBranchId, setToBranchId] = useState<string>('');
  const [sourceInventory, setSourceInventory] = useState<StoreInventoryItem[]>([]);
  const [sourceInvLoading, setSourceInvLoading] = useState(false);
  const [createLines, setCreateLines] = useState<TransferLineRow[]>([makeRow()]);
  const [createNote, setCreateNote] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Modal Từ chối
  const [rejecting, setRejecting] = useState<Transfer | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);

  // Modal Báo thiếu
  const [shortageTransfer, setShortageTransfer] = useState<Transfer | null>(null);
  const [shortageInputs, setShortageInputs] = useState<Record<string, string>>({});
  const [shortageNote, setShortageNote] = useState('');
  const [shortageError, setShortageError] = useState<string | null>(null);

  useEffect(() => {
    listStores()
      .then((list) => {
        setStores(list);
        if (!fromBranchId) {
          const initial = user?.storeId || list.find((s) => s.isMainBranch)?.id || list[0]?.id || '';
          setFromBranchId(initial);
        }
      })
      .catch(() => setStores([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.storeId]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const items = await listTransfers(statusFilter, isAdmin ? storeFilter || undefined : undefined);
      setTransfers(items);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, storeFilter, isAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  // Tải tồn kho của chi nhánh nguồn mỗi khi mở form tạo hoặc đổi chi nhánh nguồn
  useEffect(() => {
    if (!showCreate || !fromBranchId) {
      setSourceInventory([]);
      return;
    }
    let cancelled = false;
    setSourceInvLoading(true);
    listBranchInventories({ storeId: fromBranchId, size: 100 })
      .then((res) => {
        if (!cancelled) {
          setSourceInventory(res.items.filter((i) => i.quantity > 0));
        }
      })
      .catch(() => {
        if (!cancelled) setSourceInventory([]);
      })
      .finally(() => {
        if (!cancelled) setSourceInvLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showCreate, fromBranchId]);

  const activeBranchForDirection = isAdmin ? storeFilter : user?.storeId || '';

  const visibleTransfers = useMemo(() => {
    if (!directionFilter || !activeBranchForDirection) return transfers;
    return transfers.filter((t) =>
      directionFilter === 'OUTGOING'
        ? t.fromBranchId === activeBranchForDirection
        : t.toBranchId === activeBranchForDirection
    );
  }, [transfers, directionFilter, activeBranchForDirection]);

  const canApproveOrReject = (transfer: Transfer): boolean => {
    if (transfer.status !== 'PENDING') return false;
    if (isAdmin) return true;
    return !!user?.storeId && user.storeId === transfer.fromBranchId;
  };

  const canReceive = (transfer: Transfer): boolean => {
    if (transfer.status !== 'APPROVED') return false;
    if (isAdmin) return true;
    return !!user?.storeId && user.storeId === transfer.toBranchId;
  };

  const canReportShortage = (transfer: Transfer): boolean => {
    if (transfer.status !== 'PENDING' && transfer.status !== 'APPROVED') return false;
    if (isAdmin) return true;
    return !!user?.storeId && user.storeId === transfer.toBranchId;
  };

  const canCancel = (transfer: Transfer): boolean => {
    if (transfer.status !== 'PENDING') return false;
    if (isAdmin) return true;
    return (
      !!user?.storeId &&
      (user.storeId === transfer.fromBranchId || user.storeId === transfer.toBranchId)
    );
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setNotice(null);

    const src = isAdmin ? fromBranchId : user?.storeId || fromBranchId;
    if (!src) return setCreateError('Vui lòng chọn chi nhánh gửi.');
    if (!toBranchId) return setCreateError('Vui lòng chọn chi nhánh nhận.');
    if (src === toBranchId) return setCreateError('Chi nhánh gửi và chi nhánh nhận phải khác nhau.');

    const items: Array<{ itemId: string; quantity: number }> = [];
    const seen = new Set<string>();
    for (let i = 0; i < createLines.length; i += 1) {
      const row = createLines[i];
      if (!row.itemId) return setCreateError(`Dòng ${i + 1}: Vui lòng chọn sản phẩm trong kho nguồn.`);
      if (seen.has(row.itemId)) return setCreateError(`Dòng ${i + 1}: Sản phẩm bị trùng.`);
      const inv = sourceInventory.find((x) => x.inventoryId === row.itemId);
      const qty = Math.floor(Number(row.quantity));
      if (!Number.isFinite(qty) || qty <= 0) {
        return setCreateError(`Dòng ${i + 1}: Số lượng chuyển phải lớn hơn 0.`);
      }
      if (inv && qty > inv.quantity) {
        return setCreateError(
          `Dòng ${i + 1}: "${inv.name}" chỉ còn ${inv.quantity} ${inv.unit} tại chi nhánh gửi.`
        );
      }
      seen.add(row.itemId);
      items.push({ itemId: row.itemId, quantity: qty });
    }

    setCreating(true);
    try {
      const created = await createTransfer(
        {
          fromBranchId: src,
          toBranchId,
          items,
          note: createNote.trim() || undefined,
        },
        generateIdempotencyKey('trf_create')
      );
      setNotice(`Đã lập phiếu chuyển kho ${created.code} (chờ duyệt).`);
      setShowCreate(false);
      setCreateLines([makeRow()]);
      setCreateNote('');
      setToBranchId('');
      await load();
    } catch (err) {
      setCreateError(errorText(err));
    } finally {
      setCreating(false);
    }
  };

  const handleApprove = async (transfer: Transfer) => {
    setNotice(null);
    setError(null);
    if (!window.confirm(`Duyệt phiếu ${transfer.code}? Hàng sẽ trừ khỏi kho chi nhánh gửi.`)) {
      return;
    }
    setProcessingId(transfer.id);
    try {
      await approveTransfer(transfer.id, generateIdempotencyKey('trf_approve'));
      setNotice(`Đã duyệt phiếu ${transfer.code}.`);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setProcessingId(null);
    }
  };

  const handleReceive = async (transfer: Transfer) => {
    setNotice(null);
    setError(null);
    if (
      !window.confirm(
        `Xác nhận nhận hàng cho phiếu ${transfer.code}? Hàng sẽ cộng vào kho chi nhánh nhận.`
      )
    ) {
      return;
    }
    setProcessingId(transfer.id);
    try {
      await receiveTransfer(transfer.id, generateIdempotencyKey('trf_receive'));
      setNotice(`Đã nhận hàng cho phiếu ${transfer.code}.`);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setProcessingId(null);
    }
  };

  const handleCancel = async (transfer: Transfer) => {
    setNotice(null);
    setError(null);
    if (!window.confirm(`Hủy phiếu chuyển kho ${transfer.code}?`)) return;
    setProcessingId(transfer.id);
    try {
      await cancelTransfer(transfer.id, generateIdempotencyKey('trf_cancel'));
      setNotice(`Đã hủy phiếu ${transfer.code}.`);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setProcessingId(null);
    }
  };

  const openReject = (transfer: Transfer) => {
    setRejecting(transfer);
    setRejectReason('');
    setRejectError(null);
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejecting) return;
    const reason = rejectReason.trim();
    if (!reason) return setRejectError('Vui lòng nhập lý do từ chối.');
    setRejectError(null);
    setProcessingId(rejecting.id);
    try {
      await rejectTransfer(rejecting.id, reason, generateIdempotencyKey('trf_reject'));
      setNotice(`Đã từ chối phiếu ${rejecting.code}.`);
      setRejecting(null);
      setRejectReason('');
      await load();
    } catch (err) {
      setRejectError(errorText(err));
    } finally {
      setProcessingId(null);
    }
  };

  const openShortage = (transfer: Transfer) => {
    const initial: Record<string, string> = {};
    for (const item of transfer.items) {
      initial[item.itemId] = '0';
    }
    setShortageInputs(initial);
    setShortageNote('');
    setShortageError(null);
    setShortageTransfer(transfer);
  };

  const handleShortageSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shortageTransfer) return;
    setShortageError(null);

    const payload: Array<{ itemId: string; missingQuantity: number }> = [];
    for (const item of shortageTransfer.items) {
      const val = Math.floor(Number(shortageInputs[item.itemId] ?? 0));
      if (!Number.isFinite(val) || val < 0 || val > item.quantity) {
        return setShortageError(
          `Số thiếu của "${item.itemName}" phải nằm trong khoảng 0 đến ${item.quantity}.`
        );
      }
      payload.push({ itemId: item.itemId, missingQuantity: val });
    }
    if (payload.every((p) => p.missingQuantity === 0)) {
      return setShortageError('Cần nhập số lượng thiếu > 0 cho ít nhất một mặt hàng.');
    }

    setProcessingId(shortageTransfer.id);
    try {
      await reportTransferShortage(
        shortageTransfer.id,
        payload,
        shortageNote,
        generateIdempotencyKey('trf_shortage')
      );
      setNotice(`Đã gửi báo thiếu cho phiếu ${shortageTransfer.code}.`);
      setShortageTransfer(null);
      await load();
    } catch (err) {
      setShortageError(errorText(err));
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <AppLayout
      title="Chuyển kho giữa chi nhánh"
      subtitle="Lập phiếu điều chuyển theo tồn kho thực tế, duyệt xuất, nhận hàng, báo thiếu hoặc hủy phiếu."
      actions={
        <button
          type="button"
          className="admin-btn primary"
          onClick={() => {
            setShowCreate((prev) => !prev);
            setCreateError(null);
          }}
        >
          {showCreate ? 'Đóng form lập phiếu' : '+ Lập phiếu chuyển kho'}
        </button>
      }
    >
      {notice && <div className="admin-banner success">{notice}</div>}
      {error && <div className="admin-banner error">{error}</div>}

      {/* Form lập phiếu chuyển kho mới */}
      {showCreate && (
        <div className="admin-card">
          <h2>Lập phiếu chuyển kho mới</h2>
          {createError && <div className="admin-banner error">{createError}</div>}

          <form
            onSubmit={handleCreateSubmit}
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <div className="inventory-form-grid">
              <div className="admin-field">
                <label htmlFor="trf-from">Chi nhánh gửi (nguồn)</label>
                {isAdmin ? (
                  <select
                    id="trf-from"
                    value={fromBranchId}
                    onChange={(e) => {
                      setFromBranchId(e.target.value);
                      setCreateLines([makeRow()]);
                    }}
                    disabled={creating}
                  >
                    <option value="">-- Chọn chi nhánh gửi --</option>
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.id})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="trf-from"
                    type="text"
                    value={user?.storeName || fromBranchId}
                    disabled
                  />
                )}
              </div>

              <div className="admin-field">
                <label htmlFor="trf-to">Chi nhánh nhận (đích)</label>
                <select
                  id="trf-to"
                  value={toBranchId}
                  onChange={(e) => setToBranchId(e.target.value)}
                  disabled={creating}
                >
                  <option value="">-- Chọn chi nhánh nhận --</option>
                  {stores
                    .filter((s) => s.id !== fromBranchId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.id})
                      </option>
                    ))}
                </select>
              </div>

              <div className="admin-field">
                <label htmlFor="trf-note">Ghi chú (tùy chọn)</label>
                <input
                  id="trf-note"
                  type="text"
                  maxLength={250}
                  value={createNote}
                  onChange={(e) => setCreateNote(e.target.value)}
                  placeholder="VD: Điều chuyển bổ sung cuối tuần"
                  disabled={creating}
                />
              </div>
            </div>

            <div className="line-items-box">
              <div className="admin-card-head" style={{ marginBottom: 4 }}>
                <strong style={{ fontSize: 13.5 }}>
                  Chọn mặt hàng theo tồn kho hiện tại ({sourceInventory.length} mặt hàng còn tồn)
                </strong>
                <button
                  type="button"
                  className="admin-btn small"
                  onClick={() => setCreateLines((prev) => [...prev, makeRow()])}
                  disabled={creating || sourceInvLoading}
                >
                  + Thêm dòng
                </button>
              </div>

              {sourceInvLoading ? (
                <div className="admin-empty">Đang tải tồn kho chi nhánh nguồn...</div>
              ) : sourceInventory.length === 0 ? (
                <div className="admin-empty">
                  Chi nhánh nguồn chưa có mặt hàng nào còn tồn kho để chuyển.
                </div>
              ) : (
                createLines.map((row, idx) => {
                  const chosen = sourceInventory.find((x) => x.inventoryId === row.itemId);
                  return (
                    <div
                      key={row.rowKey}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '2fr 140px auto',
                        gap: 8,
                        alignItems: 'end',
                      }}
                    >
                      <div className="admin-field">
                        <label>Mặt hàng #{idx + 1}</label>
                        <select
                          value={row.itemId}
                          onChange={(e) =>
                            setCreateLines((prev) =>
                              prev.map((r) =>
                                r.rowKey === row.rowKey ? { ...r, itemId: e.target.value } : r
                              )
                            )
                          }
                          disabled={creating}
                        >
                          <option value="">-- Chọn sản phẩm --</option>
                          {sourceInventory.map((inv) => (
                            <option key={inv.inventoryId} value={inv.inventoryId}>
                              {inv.sku} — {inv.name} (Tồn: {inv.quantity} {inv.unit})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="admin-field">
                        <label>
                          Số lượng {chosen ? `(tối đa ${chosen.quantity})` : ''}
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={chosen?.quantity}
                          step={1}
                          value={row.quantity}
                          onChange={(e) =>
                            setCreateLines((prev) =>
                              prev.map((r) =>
                                r.rowKey === row.rowKey ? { ...r, quantity: e.target.value } : r
                              )
                            )
                          }
                          disabled={creating}
                        />
                      </div>

                      <button
                        type="button"
                        className="admin-btn small danger"
                        onClick={() =>
                          setCreateLines((prev) =>
                            prev.length > 1 ? prev.filter((r) => r.rowKey !== row.rowKey) : prev
                          )
                        }
                        disabled={creating || createLines.length <= 1}
                      >
                        Xóa
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className="admin-actions">
              <button
                type="submit"
                className="admin-btn primary"
                disabled={creating || sourceInventory.length === 0}
              >
                {creating ? 'Đang tạo phiếu...' : 'Tạo phiếu chuyển kho'}
              </button>
              <button
                type="button"
                className="admin-btn"
                onClick={() => setShowCreate(false)}
                disabled={creating}
              >
                Hủy
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Danh sách phiếu chuyển kho */}
      <div className="admin-card">
        <div className="admin-card-head">
          <h2>Danh sách phiếu chuyển kho ({visibleTransfers.length})</h2>
          <button
            type="button"
            className="admin-btn small"
            onClick={() => void load()}
            disabled={loading}
          >
            Làm mới
          </button>
        </div>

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

          {isAdmin && (
            <select
              value={storeFilter}
              onChange={(e) => {
                setStoreFilter(e.target.value);
                if (!e.target.value) setDirectionFilter('');
              }}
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
            value={directionFilter}
            onChange={(e) => setDirectionFilter(e.target.value as DirectionFilter)}
            aria-label="Lọc theo chiều đi/đến"
            disabled={!activeBranchForDirection}
            title={
              !activeBranchForDirection
                ? 'Chọn một chi nhánh trước để lọc chiều đi/đến'
                : 'Lọc theo chiều gửi đi hoặc nhận về'
            }
          >
            <option value="">Tất cả chiều (Đi &amp; Đến)</option>
            <option value="OUTGOING">Chiều gửi đi (Xuất)</option>
            <option value="INCOMING">Chiều nhận về (Nhập)</option>
          </select>
        </div>

        {loading ? (
          <div className="admin-empty">Đang tải danh sách phiếu chuyển kho...</div>
        ) : visibleTransfers.length === 0 ? (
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
                {visibleTransfers.map((transfer) => (
                  <tr key={transfer.id}>
                    <td>
                      <strong>{transfer.code}</strong>
                      <div className="admin-muted">Tạo bởi: {transfer.createdByName}</div>
                    </td>
                    <td>
                      {transfer.fromBranchName ?? transfer.fromBranchId ?? '—'} →{' '}
                      <strong>{transfer.toBranchName ?? transfer.toBranchId}</strong>
                    </td>
                    <td>{formatDateTime(transfer.createdAt)}</td>
                    <td>
                      {transfer.items.map((item) => (
                        <div key={item.itemId} style={{ fontSize: 12.5 }}>
                          {item.itemName}: <strong>{item.quantity}</strong> {item.unit}
                        </div>
                      ))}
                    </td>
                    <td>
                      <span
                        className={`admin-badge ${
                          transfer.status === 'RECEIVED'
                            ? ''
                            : transfer.status === 'APPROVED'
                              ? 'info'
                              : transfer.status === 'PENDING' || transfer.status === 'SHORTAGE'
                                ? 'warning'
                                : 'danger'
                        }`}
                      >
                        {STATUS_LABELS[transfer.status] ?? transfer.status}
                      </span>
                      {transfer.handledByName && (
                        <div className="admin-muted">Xử lý: {transfer.handledByName}</div>
                      )}
                      {transfer.rejectReason && (
                        <div style={{ fontSize: 12, color: 'var(--danger)' }}>
                          Lý do: {transfer.rejectReason}
                        </div>
                      )}
                      {transfer.shortageNote && (
                        <div style={{ fontSize: 12, color: 'var(--warning)' }}>
                          Thiếu: {transfer.shortageNote}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="admin-actions">
                        {canApproveOrReject(transfer) && (
                          <>
                            <button
                              className="admin-btn small primary"
                              type="button"
                              onClick={() => void handleApprove(transfer)}
                              disabled={processingId === transfer.id}
                            >
                              {processingId === transfer.id ? '...' : 'Duyệt'}
                            </button>
                            <button
                              className="admin-btn small danger"
                              type="button"
                              onClick={() => openReject(transfer)}
                              disabled={processingId === transfer.id}
                            >
                              Từ chối
                            </button>
                          </>
                        )}
                        {canReceive(transfer) && (
                          <button
                            className="admin-btn small primary"
                            type="button"
                            onClick={() => void handleReceive(transfer)}
                            disabled={processingId === transfer.id}
                          >
                            {processingId === transfer.id ? '...' : 'Nhận hàng'}
                          </button>
                        )}
                        {canReportShortage(transfer) && (
                          <button
                            className="admin-btn small warning"
                            type="button"
                            onClick={() => openShortage(transfer)}
                            disabled={processingId === transfer.id}
                          >
                            Báo thiếu
                          </button>
                        )}
                        {canCancel(transfer) && (
                          <button
                            className="admin-btn small danger"
                            type="button"
                            onClick={() => void handleCancel(transfer)}
                            disabled={processingId === transfer.id}
                          >
                            Hủy phiếu
                          </button>
                        )}
                        {!canApproveOrReject(transfer) &&
                          !canReceive(transfer) &&
                          !canReportShortage(transfer) &&
                          !canCancel(transfer) && <span className="admin-muted">—</span>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal: Từ chối phiếu */}
      {rejecting && (
        <div className="modal-backdrop" onClick={() => setRejecting(null)}>
          <div
            className="modal-card"
            style={{ maxWidth: 460 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3>Từ chối phiếu {rejecting.code}</h3>
            </div>
            {rejectError && <div className="admin-banner error">{rejectError}</div>}
            <form onSubmit={handleRejectSubmit}>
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
              <div className="admin-actions" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
                <button
                  className="admin-btn"
                  type="button"
                  onClick={() => setRejecting(null)}
                  disabled={processingId === rejecting.id}
                >
                  Đóng
                </button>
                <button
                  className="admin-btn danger"
                  type="submit"
                  disabled={processingId === rejecting.id}
                >
                  {processingId === rejecting.id ? 'Đang gửi...' : 'Xác nhận từ chối'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Báo thiếu hàng */}
      {shortageTransfer && (
        <div className="modal-backdrop" onClick={() => setShortageTransfer(null)}>
          <div
            className="modal-card"
            style={{ maxWidth: 560 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3>Báo thiếu hàng — Phiếu {shortageTransfer.code}</h3>
              <button
                type="button"
                className="admin-btn small"
                onClick={() => setShortageTransfer(null)}
              >
                Đóng
              </button>
            </div>
            {shortageError && <div className="admin-banner error">{shortageError}</div>}
            <form onSubmit={handleShortageSubmit}>
              <div className="admin-table-wrap" style={{ marginBottom: 12 }}>
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Sản phẩm</th>
                      <th>SL trên phiếu</th>
                      <th>SL thiếu</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shortageTransfer.items.map((item) => (
                      <tr key={item.itemId}>
                        <td>{item.itemName}</td>
                        <td>
                          {item.quantity} {item.unit}
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            max={item.quantity}
                            step={1}
                            value={shortageInputs[item.itemId] ?? '0'}
                            onChange={(e) =>
                              setShortageInputs((prev) => ({
                                ...prev,
                                [item.itemId]: e.target.value,
                              }))
                            }
                            style={{
                              width: 90,
                              padding: '6px 8px',
                              borderRadius: 6,
                              border: '1px solid var(--border-strong)',
                            }}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="admin-field">
                <label htmlFor="shortage-note">Ghi chú báo thiếu (tùy chọn)</label>
                <textarea
                  id="shortage-note"
                  rows={2}
                  maxLength={500}
                  value={shortageNote}
                  onChange={(e) => setShortageNote(e.target.value)}
                  placeholder="VD: Thiếu 2 thùng khi giao tới chi nhánh nhận"
                />
              </div>

              <div className="admin-actions" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
                <button
                  type="button"
                  className="admin-btn"
                  onClick={() => setShortageTransfer(null)}
                  disabled={processingId === shortageTransfer.id}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="admin-btn warning"
                  disabled={processingId === shortageTransfer.id}
                >
                  {processingId === shortageTransfer.id ? 'Đang gửi...' : 'Gửi báo thiếu'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppLayout>
  );
};
