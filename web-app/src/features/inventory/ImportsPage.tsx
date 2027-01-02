import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppLayout } from '../../components/AppLayout';
import { useAuth } from '../../context/AuthContext';
import { ApiClientError, generateIdempotencyKey } from '../../services/apiClient';
import { listStores, type Store } from '../admin/storesApi';
import { listProducts, type Product } from './catalogApi';
import {
  confirmImport,
  createImport,
  getImport,
  listImports,
  type ImportRecord,
} from './importsApi';
import '../admin/admin.css';
import './inventory.css';

const PAGE_SIZE = 15;

interface LineFormRow {
  rowKey: string;
  sku: string;
  quantity: string;
  unitCost: string;
  expiryDate: string;
}

const makeLine = (): LineFormRow => ({
  rowKey: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  sku: '',
  quantity: '10',
  unitCost: '',
  expiryDate: '',
});

const STATUS_LABELS: Record<ImportRecord['status'], string> = {
  PENDING: 'Chờ xác nhận',
  APPROVED: 'Đã duyệt',
  RECEIVED: 'Đã nhập kho',
  CANCELLED: 'Đã hủy',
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

const errorText = (err: unknown): string => {
  if (err instanceof ApiClientError) {
    const fieldMessage = err.fields ? Object.values(err.fields)[0] : null;
    return fieldMessage || err.message;
  }
  return err instanceof Error ? err.message : 'Có lỗi xảy ra.';
};

const computeTotalQuantity = (imp: ImportRecord): number => {
  if (Array.isArray(imp.items) && imp.items.length > 0) {
    return imp.items.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0);
  }
  return Number(imp.totalQuantity ?? 0);
};

const computeItemsCount = (imp: ImportRecord): number => {
  if (Array.isArray(imp.items)) return imp.items.length;
  return Number(imp.itemsCount ?? 0);
};

export const ImportsPage: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  const [stores, setStores] = useState<Store[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [filterStoreId, setFilterStoreId] = useState<string>('');
  const [createBranchId, setCreateBranchId] = useState<string>(user?.storeId ?? '');

  const [imports, setImports] = useState<ImportRecord[]>([]);
  const [detail, setDetail] = useState<ImportRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  // Form tạo phiếu nhập nhiều dòng sản phẩm
  const [lines, setLines] = useState<LineFormRow[]>([makeLine()]);
  const [note, setNote] = useState('');
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  useEffect(() => {
    listStores()
      .then((list) => {
        setStores(list);
        if (!createBranchId) {
          const initial = user?.storeId || list.find((s) => s.isMainBranch)?.id || list[0]?.id || '';
          setCreateBranchId(initial);
        }
      })
      .catch(() => setStores([]));

    listProducts({ size: 100 })
      .then((res) => setProducts(res.items))
      .catch(() => setProducts([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.storeId]);

  const loadImports = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const targetBranch = isAdmin ? filterStoreId || undefined : user?.storeId || undefined;
      const result = await listImports(targetBranch);
      setImports(result);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [isAdmin, filterStoreId, user?.storeId]);

  useEffect(() => {
    void loadImports();
  }, [loadImports]);

  const loadDetail = useCallback(async (id: string) => {
    setLoadingDetail(true);
    setLoadError(null);
    try {
      const d = await getImport(id);
      setDetail(d);
    } catch (err) {
      setLoadError(errorText(err));
      setDetail(null);
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  const updateLine = (rowKey: string, patch: Partial<LineFormRow>) => {
    setLines((prev) =>
      prev.map((row) => {
        if (row.rowKey !== rowKey) return row;
        const next = { ...row, ...patch };
        // Tự cập nhật giá nhập gợi ý từ danh mục mỗi khi đổi SKU
        if (patch.sku !== undefined && patch.sku !== row.sku) {
          const prod = products.find((p) => p.sku === patch.sku);
          if (prod) {
            const suggested = prod.costPrice ?? Math.round(prod.price * 0.65);
            next.unitCost = suggested > 0 ? String(suggested) : '';
          } else {
            next.unitCost = '';
          }
        }
        return next;
      })
    );
  };

  const addLine = () => setLines((prev) => [...prev, makeLine()]);
  const removeLine = (rowKey: string) =>
    setLines((prev) => (prev.length > 1 ? prev.filter((r) => r.rowKey !== rowKey) : prev));

  const resetCreateForm = () => {
    setLines([makeLine()]);
    setNote('');
    setCreateError(null);
  };

  const draftSummary = useMemo(() => {
    let qty = 0;
    let totalCost = 0;
    for (const line of lines) {
      const q = Number(line.quantity) || 0;
      const c = Number(line.unitCost) || 0;
      if (q > 0) qty += q;
      if (q > 0 && c > 0) totalCost += q * c;
    }
    return { qty, totalCost };
  }, [lines]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setNotice(null);

    const branchId = isAdmin ? createBranchId : user?.storeId || createBranchId;
    if (!branchId) {
      setCreateError('Vui lòng chọn chi nhánh nhận hàng.');
      return;
    }

    const parsedLines: Array<{
      sku: string;
      quantity: number;
      unitCost: number;
      expiryDate?: string | null;
    }> = [];
    const seenSkus = new Set<string>();

    for (let i = 0; i < lines.length; i += 1) {
      const row = lines[i];
      const sku = row.sku.trim();
      const quantity = Math.floor(Number(row.quantity));
      const unitCost = Math.round(Number(row.unitCost));
      if (!sku) return setCreateError(`Dòng ${i + 1}: Vui lòng chọn sản phẩm (SKU).`);
      if (seenSkus.has(sku)) {
        return setCreateError(`Dòng ${i + 1}: Mã SKU ${sku} bị trùng trong cùng phiếu nhập.`);
      }
      if (!Number.isFinite(quantity) || quantity <= 0) {
        return setCreateError(`Dòng ${i + 1}: Số lượng nhập phải là số nguyên lớn hơn 0.`);
      }
      if (!Number.isFinite(unitCost) || unitCost <= 0) {
        return setCreateError(`Dòng ${i + 1}: Giá nhập (unitCost) phải lớn hơn 0.`);
      }
      seenSkus.add(sku);
      parsedLines.push({
        sku,
        quantity,
        unitCost,
        expiryDate: row.expiryDate.trim() || null,
      });
    }

    setCreateLoading(true);
    try {
      const created = await createImport(
        {
          branchId,
          lines: parsedLines,
          note: note.trim() || undefined,
        },
        generateIdempotencyKey('imp')
      );
      setNotice(`Đã tạo phiếu nhập kho ${created.code} (${parsedLines.length} mặt hàng).`);
      resetCreateForm();
      await loadImports();
    } catch (err) {
      setCreateError(errorText(err));
    } finally {
      setCreateLoading(false);
    }
  };

  const handleConfirm = async (importId: string) => {
    if (!window.confirm('Xác nhận đã nhận đủ hàng cho phiếu nhập này?')) return;
    setNotice(null);
    setLoadError(null);
    setConfirmingId(importId);
    try {
      await confirmImport(importId, generateIdempotencyKey('imp_confirm'));
      setNotice('Đã xác nhận phiếu nhập kho.');
      await loadImports();
      if (detail?.id === importId) {
        setDetail(await getImport(importId));
      }
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setConfirmingId(null);
    }
  };

  const totalPages = Math.max(1, Math.ceil(imports.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedImports = useMemo(
    () => imports.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [imports, safePage]
  );

  const storeNameOf = (id: string | undefined | null): string => {
    if (!id) return '—';
    return stores.find((s) => s.id === id)?.name ?? id;
  };

  return (
    <AppLayout
      title="Phiếu nhập kho"
      subtitle="Lập phiếu nhập hàng nhiều sản phẩm từ nhà cung cấp, theo dõi giá nhập, lô hạn dùng và xác nhận nhập kho."
    >
      {notice && <div className="admin-banner success">{notice}</div>}
      {loadError && <div className="admin-banner error">{loadError}</div>}

      {/* Form tạo phiếu nhập nhiều dòng sản phẩm */}
      <div className="admin-card">
        <h2>Tạo phiếu nhập kho mới</h2>
        {createError && <div className="admin-banner error">{createError}</div>}

        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="inventory-form-grid">
            <div className="admin-field">
              <label htmlFor="import-branch">Chi nhánh nhận hàng</label>
              {isAdmin ? (
                <select
                  id="import-branch"
                  value={createBranchId}
                  onChange={(e) => setCreateBranchId(e.target.value)}
                  disabled={createLoading}
                >
                  <option value="">-- Chọn chi nhánh --</option>
                  {stores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name} ({store.id})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="import-branch"
                  type="text"
                  value={user?.storeName || storeNameOf(user?.storeId)}
                  disabled
                />
              )}
            </div>

            <div className="admin-field" style={{ gridColumn: 'span 2' }}>
              <label htmlFor="import-note">Ghi chú phiếu nhập (tùy chọn)</label>
              <input
                id="import-note"
                type="text"
                value={note}
                maxLength={250}
                onChange={(e) => setNote(e.target.value)}
                placeholder="VD: Nhập hàng đợt 1 từ NPP Sài Gòn"
                disabled={createLoading}
              />
            </div>
          </div>

          <div className="line-items-box">
            <div className="admin-card-head" style={{ marginBottom: 4 }}>
              <strong style={{ fontSize: 13.5 }}>
                Danh sách mặt hàng nhập ({lines.length} dòng)
              </strong>
              <button
                type="button"
                className="admin-btn small"
                onClick={addLine}
                disabled={createLoading}
              >
                + Thêm dòng sản phẩm
              </button>
            </div>

            {lines.map((row, idx) => (
              <div className="line-item-row" key={row.rowKey}>
                <div className="admin-field">
                  <label>Sản phẩm #{idx + 1}</label>
                  <select
                    value={row.sku}
                    onChange={(e) => updateLine(row.rowKey, { sku: e.target.value })}
                    disabled={createLoading}
                  >
                    <option value="">-- Chọn sản phẩm (SKU) --</option>
                    {products.map((prod) => (
                      <option key={prod.sku} value={prod.sku}>
                        {prod.sku} — {prod.name} ({prod.unit})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="admin-field">
                  <label>Số lượng</label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={row.quantity}
                    onChange={(e) => updateLine(row.rowKey, { quantity: e.target.value })}
                    placeholder="SL"
                    disabled={createLoading}
                  />
                </div>

                <div className="admin-field">
                  <label>Giá nhập (đ)</label>
                  <input
                    type="number"
                    min={1}
                    step={100}
                    value={row.unitCost}
                    onChange={(e) => updateLine(row.rowKey, { unitCost: e.target.value })}
                    placeholder="VD: 8000"
                    disabled={createLoading}
                  />
                </div>

                <div className="admin-field">
                  <label>Hạn sử dụng (tùy chọn)</label>
                  <input
                    type="date"
                    value={row.expiryDate}
                    onChange={(e) => updateLine(row.rowKey, { expiryDate: e.target.value })}
                    disabled={createLoading}
                  />
                </div>

                <button
                  type="button"
                  className="admin-btn small danger"
                  onClick={() => removeLine(row.rowKey)}
                  disabled={createLoading || lines.length <= 1}
                  title="Xóa dòng"
                >
                  Xóa
                </button>
              </div>
            ))}

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingTop: 8,
                borderTop: '1px solid var(--border)',
                fontSize: 13.5,
              }}
            >
              <span>
                Tổng số lượng: <strong>{draftSummary.qty.toLocaleString('vi-VN')}</strong>
              </span>
              <span>
                Tổng giá trị nhập:{' '}
                <strong style={{ color: 'var(--brand)', fontSize: 15 }}>
                  {formatMoney(draftSummary.totalCost)}
                </strong>
              </span>
            </div>
          </div>

          <div className="admin-actions">
            <button className="admin-btn primary" type="submit" disabled={createLoading}>
              {createLoading ? 'Đang lưu phiếu nhập...' : 'Tạo phiếu nhập kho'}
            </button>
            <button
              className="admin-btn"
              type="button"
              onClick={resetCreateForm}
              disabled={createLoading}
            >
              Làm trống form
            </button>
          </div>
        </form>
      </div>

      {/* Chi tiết phiếu nhập */}
      {detail && (
        <div className="admin-card">
          <div className="admin-card-head">
            <h2>
              Chi tiết phiếu nhập {detail.code} — {detail.toBranchName ?? storeNameOf(detail.toBranchId)}
            </h2>
            <button className="admin-btn small" type="button" onClick={() => setDetail(null)}>
              Đóng
            </button>
          </div>

          {detail.note && <p className="admin-muted">Ghi chú: {detail.note}</p>}

          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Mặt hàng</th>
                  <th>Đơn vị</th>
                  <th>Số lượng nhập</th>
                  <th>Giá nhập</th>
                  <th>Hạn sử dụng</th>
                </tr>
              </thead>
              <tbody>
                {(detail.items ?? []).map((item, idx) => (
                  <tr key={item.itemId ?? item.sku ?? idx}>
                    <td>
                      <strong>{item.itemName ?? item.name ?? item.sku ?? '—'}</strong>
                    </td>
                    <td>{item.unit}</td>
                    <td>{item.quantity.toLocaleString('vi-VN')}</td>
                    <td>{formatMoney(item.importPrice ?? item.unitCost)}</td>
                    <td>
                      {item.expiryDate
                        ? new Date(item.expiryDate).toLocaleDateString('vi-VN')
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Danh sách phiếu nhập */}
      <div className="admin-card">
        <div className="admin-card-head">
          <h2>Danh sách phiếu nhập kho ({imports.length})</h2>
          <div className="admin-actions">
            {isAdmin && (
              <select
                value={filterStoreId}
                onChange={(e) => {
                  setFilterStoreId(e.target.value);
                  setPage(1);
                }}
                aria-label="Lọc phiếu nhập theo chi nhánh"
                style={{
                  padding: '7px 10px',
                  borderRadius: 8,
                  border: '1px solid var(--border-strong)',
                }}
              >
                <option value="">Tất cả chi nhánh</option>
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="admin-btn small"
              onClick={() => void loadImports()}
              disabled={loading}
            >
              Làm mới
            </button>
          </div>
        </div>

        {loading ? (
          <div className="admin-empty">Đang tải danh sách phiếu nhập...</div>
        ) : pagedImports.length === 0 ? (
          <div className="admin-empty">Chưa có phiếu nhập kho nào.</div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Mã phiếu</th>
                  <th>Chi nhánh nhận</th>
                  <th>Trạng thái</th>
                  <th>Tổng SL</th>
                  <th>Số mặt hàng</th>
                  <th>Người tạo</th>
                  <th>Ngày tạo</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {pagedImports.map((imp) => (
                  <tr key={imp.id}>
                    <td>
                      <strong>{imp.code}</strong>
                    </td>
                    <td>{imp.toBranchName ?? storeNameOf(imp.toBranchId)}</td>
                    <td>
                      <span
                        className={`admin-badge ${
                          imp.status === 'RECEIVED'
                            ? ''
                            : imp.status === 'PENDING'
                              ? 'warning'
                              : imp.status === 'CANCELLED'
                                ? 'danger'
                                : 'info'
                        }`}
                      >
                        {STATUS_LABELS[imp.status] ?? imp.status}
                      </span>
                    </td>
                    <td>
                      <strong>{computeTotalQuantity(imp).toLocaleString('vi-VN')}</strong>
                    </td>
                    <td>{computeItemsCount(imp)} mặt hàng</td>
                    <td>{imp.createdByName}</td>
                    <td>{formatDateTime(imp.createdAt)}</td>
                    <td>
                      <div className="admin-actions">
                        <button
                          className="admin-btn small"
                          type="button"
                          onClick={() => void loadDetail(imp.id)}
                          disabled={loadingDetail}
                        >
                          Xem
                        </button>
                        {imp.status === 'PENDING' && (
                          <button
                            className="admin-btn small primary"
                            type="button"
                            onClick={() => void handleConfirm(imp.id)}
                            disabled={confirmingId === imp.id}
                          >
                            {confirmingId === imp.id ? 'Đang xác nhận...' : 'Xác nhận'}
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
            Tổng {imports.length} phiếu · Trang {safePage}/{totalPages}
          </span>
          <div className="admin-actions">
            <button
              className="admin-btn small"
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={loading || safePage <= 1}
            >
              ← Trang trước
            </button>
            <button
              className="admin-btn small"
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={loading || safePage >= totalPages}
            >
              Trang sau →
            </button>
          </div>
        </div>
      </div>
    </AppLayout>
  );
};
