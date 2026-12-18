import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError } from '../../services/apiClient';
import { useAuth } from '../../context/AuthContext';
import { listStores, type Store } from '../admin/storesApi';
import {
  cancelAudit,
  closeAudit,
  createAudit,
  getAudit,
  listAudits,
  listStoreInventory,
  updateAuditCounts,
  type Audit,
  type AuditStatus,
  type InventoryOption,
} from './auditsApi';
import '../admin/admin.css';
import './inventory.css';

const STATUS_LABELS: Record<AuditStatus, string> = {
  DRAFT: 'Đang đếm',
  COUNTED: 'Đã đếm đủ',
  CLOSED: 'Đã chốt',
  CANCELLED: 'Đã huỷ',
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

const isLocked = (audit: Audit | null): boolean =>
  !!audit && (audit.status === 'CLOSED' || audit.status === 'CANCELLED');

export const AuditsPage: React.FC = () => {
  const { user, logout } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  const [stores, setStores] = useState<Store[]>([]);
  const [audits, setAudits] = useState<Audit[]>([]);
  const [statusFilter, setStatusFilter] = useState<AuditStatus | ''>('');
  const [storeFilter, setStoreFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  const [createStoreId, setCreateStoreId] = useState('');
  const [createNote, setCreateNote] = useState('');
  const [inventoryOptions, setInventoryOptions] = useState<InventoryOption[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [selectedSkus, setSelectedSkus] = useState<string[]>([]);

  const [activeAudit, setActiveAudit] = useState<Audit | null>(null);
  const [countInputs, setCountInputs] = useState<Record<string, string>>({});
  const [detailLoading, setDetailLoading] = useState(false);

  const load = useCallback(async (status: AuditStatus | '', storeId: string) => {
    setLoading(true);
    setError(null);
    try {
      const items = await listAudits({ status, storeId: storeId || undefined });
      setAudits(items);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(statusFilter, isAdmin ? storeFilter : '');
  }, [load, statusFilter, storeFilter, isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    listStores()
      .then((items) => setStores(items))
      .catch(() => setStores([]));
  }, [isAdmin]);

  const loadInventoryOptions = useCallback(async (storeId: string) => {
    setOptionsLoading(true);
    setSelectedSkus([]);
    try {
      const items = await listStoreInventory(storeId || undefined);
      setInventoryOptions(items);
    } catch (err) {
      setInventoryOptions([]);
      setError(errorText(err));
    } finally {
      setOptionsLoading(false);
    }
  }, []);

  const openCreate = () => {
    setNotice(null);
    setError(null);
    setShowCreate(true);
    const initialStore = isAdmin ? createStoreId : '';
    setCreateNote('');
    if (!isAdmin || initialStore) {
      loadInventoryOptions(initialStore);
    } else {
      setInventoryOptions([]);
      setSelectedSkus([]);
    }
  };

  const openAudit = async (auditId: string) => {
    setNotice(null);
    setError(null);
    setDetailLoading(true);
    try {
      const detail = await getAudit(auditId);
      setActiveAudit(detail);
      const inputs: Record<string, string> = {};
      for (const item of detail.items ?? []) {
        inputs[item.sku] =
          item.countedQuantity === null || item.countedQuantity === undefined
            ? ''
            : String(item.countedQuantity);
      }
      setCountInputs(inputs);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setDetailLoading(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setError(null);
    const storeId = isAdmin ? createStoreId : undefined;
    if (isAdmin && !storeId) {
      setError('Vui lòng chọn chi nhánh kiểm kê.');
      return;
    }
    setProcessing(true);
    try {
      const created = await createAudit({
        storeId,
        note: createNote.trim() || undefined,
        items: selectedSkus.length > 0 ? selectedSkus : undefined,
      });
      setNotice(`Đã tạo phiếu kiểm kê ${created.id} (${created.itemCount} mặt hàng).`);
      setShowCreate(false);
      setCreateNote('');
      setSelectedSkus([]);
      await load(statusFilter, isAdmin ? storeFilter : '');
      await openAudit(created.id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setProcessing(false);
    }
  };

  const toggleSku = (sku: string) => {
    setSelectedSkus((prev) =>
      prev.includes(sku) ? prev.filter((item) => item !== sku) : [...prev, sku]
    );
  };

  const editable = !!activeAudit && !isLocked(activeAudit);

  const parseCount = (sku: string): number | null => {
    const raw = (countInputs[sku] ?? '').trim();
    if (raw === '') return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) return Number.NaN;
    return value;
  };

  const handleSaveCounts = async () => {
    if (!activeAudit) return;
    setNotice(null);
    setError(null);
    const items: { sku: string; countedQuantity: number }[] = [];
    for (const item of activeAudit.items ?? []) {
      const value = parseCount(item.sku);
      if (value === null) continue;
      if (Number.isNaN(value)) {
        setError(`Số đếm của ${item.productName} phải là số nguyên không âm.`);
        return;
      }
      items.push({ sku: item.sku, countedQuantity: value });
    }
    if (items.length === 0) {
      setError('Vui lòng nhập ít nhất một số đếm thực tế.');
      return;
    }
    setProcessing(true);
    try {
      const updated = await updateAuditCounts(activeAudit.id, items);
      setActiveAudit(updated);
      setNotice(
        updated.status === 'COUNTED'
          ? 'Đã nhập đủ số đếm. Phiếu sẵn sàng chốt.'
          : 'Đã lưu số đếm thực tế.'
      );
      await load(statusFilter, isAdmin ? storeFilter : '');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setProcessing(false);
    }
  };

  const handleClose = async () => {
    if (!activeAudit) return;
    setNotice(null);
    setError(null);
    const ok = window.confirm(
      `Chốt phiếu ${activeAudit.id}? Tồn kho chi nhánh sẽ được điều chỉnh theo số đếm thực tế và phiếu không sửa được nữa.`
    );
    if (!ok) return;
    setProcessing(true);
    try {
      const closed = await closeAudit(activeAudit.id);
      const adjusted = closed.adjustments?.length ?? 0;
      setActiveAudit(closed);
      setNotice(`Đã chốt phiếu ${closed.id}. Điều chỉnh ${adjusted} mặt hàng.`);
      await load(statusFilter, isAdmin ? storeFilter : '');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setProcessing(false);
    }
  };

  const handleCancel = async (audit: Audit) => {
    setNotice(null);
    setError(null);
    const ok = window.confirm(`Huỷ phiếu kiểm kê ${audit.id}?`);
    if (!ok) return;
    setProcessing(true);
    try {
      const cancelled = await cancelAudit(audit.id);
      setNotice(`Đã huỷ phiếu ${audit.id}.`);
      if (activeAudit?.id === audit.id) setActiveAudit(cancelled);
      await load(statusFilter, isAdmin ? storeFilter : '');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setProcessing(false);
    }
  };

  const warehouseLabel = (audit: Audit): string =>
    audit.branchName ?? audit.branchId ?? '—';

  return (
    <div className="admin-shell">
      <div className="admin-container">
        <div className="admin-topbar">
          <div>
            <h1>Kiểm kê kho</h1>
            <p>Tạo phiếu kiểm kê, nhập số đếm thực tế và chốt để điều chỉnh tồn kho.</p>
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
            <Link className="admin-link" to="/catalog-inventory/transfers">
              Chuyển kho
            </Link>
            <Link className="admin-link" to="/catalog-inventory/alerts">
              Cảnh báo tồn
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

        <div className="admin-card">
          <div className="admin-topbar" style={{ marginBottom: 12 }}>
            <h2>Danh sách phiếu kiểm kê</h2>
            <div className="admin-actions">
              <button
                className="admin-btn primary"
                type="button"
                onClick={() => (showCreate ? setShowCreate(false) : openCreate())}
              >
                {showCreate ? 'Đóng form' : '+ Tạo phiếu kiểm kê'}
              </button>
            </div>
          </div>

          <div className="inventory-filters">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as AuditStatus | '')}
              aria-label="Lọc theo trạng thái"
            >
              <option value="">Tất cả trạng thái</option>
              <option value="DRAFT">Đang đếm</option>
              <option value="COUNTED">Đã đếm đủ</option>
              <option value="CLOSED">Đã chốt</option>
              <option value="CANCELLED">Đã huỷ</option>
            </select>
            {isAdmin ? (
              <select
                value={storeFilter}
                onChange={(e) => setStoreFilter(e.target.value)}
                aria-label="Lọc theo chi nhánh"
              >
                <option value="">Tất cả chi nhánh</option>
                {stores.map((store) => (
                  <option key={store.id} value={store.id}>
                    {store.name}
                  </option>
                ))}
              </select>
            ) : (
              <span style={{ color: 'var(--muted)', fontSize: 13 }}>
                Chi nhánh: {user?.storeName ?? user?.storeId ?? '—'}
              </span>
            )}
          </div>

          {loading ? (
            <div className="admin-empty">Đang tải danh sách...</div>
          ) : audits.length === 0 ? (
            <div className="admin-empty">Chưa có phiếu kiểm kê nào.</div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Mã phiếu</th>
                    <th>Chi nhánh</th>
                    <th>Ngày tạo</th>
                    <th>Người tạo</th>
                    <th>Mặt hàng</th>
                    <th>Trạng thái</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {audits.map((audit) => (
                    <tr key={audit.id}>
                      <td>{audit.id}</td>
                      <td>{warehouseLabel(audit)}</td>
                      <td>{formatDateTime(audit.createdAt)}</td>
                      <td>{audit.createdByName}</td>
                      <td>
                        {audit.countedItemCount}/{audit.itemCount} đã đếm
                      </td>
                      <td>
                        <span
                          className={
                            audit.status === 'DRAFT'
                              ? 'admin-badge'
                              : audit.status === 'COUNTED'
                                ? 'admin-badge'
                                : 'admin-badge inactive'
                          }
                        >
                          {STATUS_LABELS[audit.status] ?? audit.status}
                        </span>
                        {audit.closedByName && (
                          <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                            {audit.closedByName}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="admin-actions">
                          <button
                            className="admin-btn small"
                            type="button"
                            onClick={() => openAudit(audit.id)}
                            disabled={detailLoading}
                          >
                            {isLocked(audit) ? 'Xem' : 'Nhập đếm'}
                          </button>
                          {!isLocked(audit) && (
                            <button
                              className="admin-btn small danger"
                              type="button"
                              onClick={() => handleCancel(audit)}
                              disabled={processing}
                            >
                              Huỷ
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
        </div>

        {showCreate && (
          <div className="admin-card">
            <h2>Tạo phiếu kiểm kê</h2>
            <form className="admin-form" onSubmit={handleCreateSubmit}>
              <div className="admin-field">
                <label htmlFor="audit-store">Chi nhánh</label>
                {isAdmin ? (
                  <select
                    id="audit-store"
                    value={createStoreId}
                    onChange={(e) => {
                      setCreateStoreId(e.target.value);
                      if (e.target.value) {
                        loadInventoryOptions(e.target.value);
                      } else {
                        setInventoryOptions([]);
                        setSelectedSkus([]);
                      }
                    }}
                    disabled={processing}
                  >
                    <option value="">-- Chọn chi nhánh --</option>
                    {stores.map((store) => (
                      <option key={store.id} value={store.id}>
                        {store.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div style={{ color: 'var(--muted)', fontSize: 13 }}>
                    {user?.storeName ?? user?.storeId ?? '—'}
                  </div>
                )}
              </div>

              <div className="admin-field">
                <label htmlFor="audit-note">Ghi chú</label>
                <input
                  id="audit-note"
                  value={createNote}
                  maxLength={500}
                  onChange={(e) => setCreateNote(e.target.value)}
                  placeholder="VD: Kiểm kê cuối ngày"
                  disabled={processing}
                />
              </div>

              <div className="admin-field">
                <label>Mặt hàng kiểm kê</label>
                {isAdmin && !createStoreId ? (
                  <div style={{ color: 'var(--muted)', fontSize: 13 }}>
                    Chọn chi nhánh để xem mặt hàng.
                  </div>
                ) : optionsLoading ? (
                  <div style={{ color: 'var(--muted)', fontSize: 13 }}>
                    Đang tải mặt hàng...
                  </div>
                ) : inventoryOptions.length === 0 ? (
                  <div style={{ color: 'var(--muted)', fontSize: 13 }}>
                    Chi nhánh chưa có mặt hàng trong kho.
                  </div>
                ) : (
                  <>
                    <div className="admin-actions" style={{ marginBottom: 8 }}>
                      <button
                        className="admin-btn small"
                        type="button"
                        onClick={() => setSelectedSkus(inventoryOptions.map((o) => o.sku))}
                      >
                        Chọn tất cả
                      </button>
                      <button
                        className="admin-btn small"
                        type="button"
                        onClick={() => setSelectedSkus([])}
                      >
                        Bỏ chọn
                      </button>
                      <span style={{ color: 'var(--muted)', fontSize: 12 }}>
                        Không chọn mặt hàng nào = kiểm kê toàn bộ kho chi nhánh.
                      </span>
                    </div>
                    <div
                      style={{
                        maxHeight: 220,
                        overflowY: 'auto',
                        border: '1px solid var(--border, #334155)',
                        borderRadius: 8,
                        padding: 8,
                      }}
                    >
                      {inventoryOptions.map((option) => (
                        <label
                          key={option.sku}
                          style={{
                            display: 'flex',
                            gap: 8,
                            alignItems: 'center',
                            padding: '4px 0',
                            fontSize: 13,
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={selectedSkus.includes(option.sku)}
                            onChange={() => toggleSku(option.sku)}
                            disabled={processing}
                          />
                          <span>
                            {option.sku} — {option.name} (tồn {option.quantity} {option.unit})
                          </span>
                        </label>
                      ))}
                    </div>
                  </>
                )}
              </div>

              <div className="admin-actions">
                <button className="admin-btn primary" type="submit" disabled={processing}>
                  {processing ? 'Đang tạo...' : 'Tạo phiếu'}
                </button>
                <button
                  className="admin-btn"
                  type="button"
                  onClick={() => setShowCreate(false)}
                  disabled={processing}
                >
                  Hủy
                </button>
              </div>
            </form>
          </div>
        )}

        {activeAudit && (
          <div className="admin-card">
            <div className="admin-topbar" style={{ marginBottom: 12 }}>
              <div>
                <h2>Phiếu kiểm kê {activeAudit.id}</h2>
                <p style={{ fontSize: 13, color: 'var(--muted)' }}>
                  Chi nhánh: {warehouseLabel(activeAudit)} · Trạng thái:{' '}
                  {STATUS_LABELS[activeAudit.status] ?? activeAudit.status} · Tạo bởi{' '}
                  {activeAudit.createdByName} lúc {formatDateTime(activeAudit.createdAt)}
                  {activeAudit.closedAt &&
                    ` · Chốt bởi ${activeAudit.closedByName ?? '—'} lúc ${formatDateTime(activeAudit.closedAt)}`}
                  {activeAudit.note ? ` · Ghi chú: ${activeAudit.note}` : ''}
                </p>
              </div>
              <div className="admin-actions">
                <button
                  className="admin-btn small"
                  type="button"
                  onClick={() => openAudit(activeAudit.id)}
                  disabled={detailLoading || processing}
                >
                  Tải lại
                </button>
              </div>
            </div>

            {activeAudit.items && activeAudit.items.length > 0 ? (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Sản phẩm</th>
                      <th>Đơn vị</th>
                      <th>Tồn hệ thống</th>
                      <th>Số đếm thực tế</th>
                      <th>Chênh lệch</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeAudit.items.map((item) => {
                      const parsed = parseCount(item.sku);
                      const diff =
                        parsed === null || Number.isNaN(parsed)
                          ? null
                          : parsed - item.systemQuantity;
                      return (
                        <tr key={item.sku}>
                          <td>{item.sku}</td>
                          <td>{item.productName}</td>
                          <td>{item.unit}</td>
                          <td>{item.systemQuantity}</td>
                          <td>
                            {editable ? (
                              <input
                                type="number"
                                min={0}
                                step={1}
                                value={countInputs[item.sku] ?? ''}
                                onChange={(e) =>
                                  setCountInputs((prev) => ({
                                    ...prev,
                                    [item.sku]: e.target.value,
                                  }))
                                }
                                style={{ width: 90 }}
                                disabled={processing}
                                aria-label={`Số đếm thực tế ${item.sku}`}
                              />
                            ) : (
                              item.countedQuantity ?? '—'
                            )}
                          </td>
                          <td>
                            {diff === null ? (
                              '—'
                            ) : (
                              <span
                                className="admin-badge"
                                style={
                                  diff === 0
                                    ? undefined
                                    : diff > 0
                                      ? { background: '#166534', color: '#dcfce7' }
                                      : { background: '#991b1b', color: '#fee2e2' }
                                }
                              >
                                {diff > 0 ? `+${diff}` : diff}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="admin-empty">Phiếu không có mặt hàng.</div>
            )}

            {editable && (
              <div className="admin-actions" style={{ marginTop: 12 }}>
                <button
                  className="admin-btn primary"
                  type="button"
                  onClick={handleSaveCounts}
                  disabled={processing}
                >
                  {processing ? 'Đang lưu...' : 'Lưu số đếm'}
                </button>
                <button
                  className="admin-btn primary"
                  type="button"
                  onClick={handleClose}
                  disabled={processing || activeAudit.status !== 'COUNTED'}
                  title={
                    activeAudit.status !== 'COUNTED'
                      ? 'Nhập đủ số đếm cho tất cả mặt hàng trước khi chốt'
                      : undefined
                  }
                >
                  {processing ? 'Đang xử lý...' : 'Chốt phiếu'}
                </button>
                <button
                  className="admin-btn danger"
                  type="button"
                  onClick={() => handleCancel(activeAudit)}
                  disabled={processing}
                >
                  Huỷ phiếu
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
