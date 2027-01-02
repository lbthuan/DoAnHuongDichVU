import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError } from '../../services/apiClient';
import { useAuth } from '../../context/AuthContext';
import {
  listImports,
  getImport,
  createImport,
  confirmImport,
  type Import,
  type ImportDetail,
} from './importsApi';
import '../admin/admin.css';
import './inventory.css';

const PAGE_SIZE = 20;

const formatMoney = (value: number | null | undefined): string =>
  value === null || value === undefined ? '—' : value.toLocaleString('vi-VN');

const errorText = (err: unknown): string => {
  if (err instanceof ApiClientError) {
    const fieldMessage = err.fields ? Object.values(err.fields)[0] : null;
    return fieldMessage || err.message;
  }
  return err instanceof Error ? err.message : 'Có lỗi xảy ra.';
};

export const ImportsPage: React.FC = () => {
  const { user, logout } = useAuth();
  const branchId = user?.storeId ?? 'b1';

  const [imports, setImports] = useState<Import[]>([]);
  const [detail, setDetail] = useState<ImportDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);

  // Form tạo phiếu nhập mới.
  const [createForm, setCreateForm] = useState({
    sku: '',
    quantity: '',
    note: '',
  });
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const loadImports = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await listImports(branchId ?? undefined, PAGE_SIZE, (page - 1) * PAGE_SIZE);
      setImports(result);
      setTotal(result.length);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [branchId, page]);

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

  useEffect(() => {
    loadImports();
  }, [loadImports]);

  const resetCreateForm = () => {
    setCreateForm({ sku: '', quantity: '', note: '' });
    setCreateError(null);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setNotice(null);

    const sku = createForm.sku.trim();
    const quantityText = createForm.quantity.trim();
    const note = createForm.note.trim() || null;

    if (!sku) {
      setCreateError('Mã SKU không được để trống.');
      return;
    }
    if (!quantityText || Number.isNaN(Number(quantityText)) || Number(quantityText) <= 0) {
      setCreateError('Số lượng nhập phải là số nguyên lớn hơn 0.');
      return;
    }

    setCreateLoading(true);
    try {
      await createImport(branchId ?? 'b1', [{ sku, quantity: Number(quantityText) }], note || undefined);
      setNotice('Đã tạo phiếu nhập kho.');
      resetCreateForm();
      await loadImports();
    } catch (err) {
      setCreateError(errorText(err));
    } finally {
      setCreateLoading(false);
    }
  };

  const handleConfirm = async (importId: string) => {
    if (!window.confirm('Bạn có chắc muốn xác nhận phiếu nhập này?')) return;
    setNotice(null);
    setLoadError(null);
    try {
      await confirmImport(importId);
      setNotice('Đã xác nhận phiếu nhập.');
      await loadImports();
      if (detail?.id === importId) {
        const updated = await getImport(importId);
        setDetail(updated);
      }
    } catch (err) {
      setLoadError(errorText(err));
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="admin-shell">
      <div className="admin-container">
        <div className="admin-topbar">
          <div>
            <h1>Phiếu nhập kho</h1>
            <p>Xem danh sách phiếu nhập, chi tiết và ghi nhận đã nhận hàng.</p>
          </div>
          <nav className="admin-nav">
            <Link className="admin-link" to="/catalog-inventory/products">
              Sản phẩm
            </Link>
            <Link className="admin-link" to="/catalog-inventory/categories">
              Danh mục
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
            <Link className="admin-link" to="/catalog-inventory/expired-disposals">
              Hàng hết hạn
            </Link>
            <Link className="admin-link" to="/admin/stores">
              Chi nhánh
            </Link>
            <Link className="admin-link" to="/admin/promotions">
              Khuyến mãi
            </Link>
            <Link className="admin-link" to="/admin/reports">
              Báo cáo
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
        {loadError && <div className="admin-banner error">{loadError}</div>}

        {/* Danh sách phiếu nhập */}
        <div className="admin-card">
          <h2>Danh sách phiếu nhập kho</h2>

          {loading ? (
            <div className="admin-empty">Đang tải danh sách...</div>
          ) : imports.length === 0 ? (
            <div className="admin-empty">Không có phiếu nhập nào.</div>
          ) : (
            <>
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Mã phiếu</th>
                      <th>Chi nhánh nhận</th>
                      <th>Tình trạng</th>
                      <th>Số lượng tổng</th>
                      <th>Mặt hàng</th>
                      <th>Người tạo</th>
                      <th>Ngày tạo</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {imports.map((imp) => (
                      <tr key={imp.id}>
                        <td>{imp.code}</td>
                        <td>{imp.toBranchName}</td>
                        <td>
                          <span
                            className={
                              imp.status === 'RECEIVED'
                                ? 'admin-badge'
                                : imp.status === 'APPROVED'
                                  ? 'admin-badge inactive'
                                  : imp.status === 'PENDING'
                                    ? 'admin-badge inactive'
                                    : 'admin-badge'
                            }
                          >
                            {imp.status === 'PENDING' ? 'Chờ xác nhận' : imp.status}
                          </span>
                        </td>
                        <td>{formatMoney(imp.totalQuantity)}</td>
                        <td>{imp.itemsCount} mặt hàng</td>
                        <td>{imp.createdByName}</td>
                        <td>{new Date(imp.createdAt).toLocaleDateString('vi-VN')}</td>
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
                            {imp.status === 'RECEIVED' && (
                              <button
                                className="admin-btn small primary"
                                type="button"
                                onClick={() => void handleConfirm(imp.id)}
                                disabled={loadingDetail}
                              >
                                Xác nhận
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="inventory-pager">
                <span>
                  Tổng {total} phiếu · Trang {page}/{totalPages}
                </span>
                <div className="admin-actions">
                  <button
                    className="admin-btn small"
                    type="button"
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={loading || page <= 1}
                  >
                    ← Trang trước
                  </button>
                  <button
                    className="admin-btn small"
                    type="button"
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={loading || page >= totalPages}
                  >
                    Trang sau →
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Chi tiết phiếu nhập */}
        {detail && (
          <div className="admin-card">
            <h2>Chi tiết phiếu nhập {detail.code}</h2>

            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th>Tên sản phẩm</th>
                    <th>Đơn vị</th>
                    <th>Số lượng nhập</th>
                    <th>Đã nhận</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.items.map((item) => (
                    <tr key={item.sku}>
                      <td>{item.sku}</td>
                      <td>{item.name}</td>
                      <td>{item.unit}</td>
                      <td>{formatMoney(item.quantity)}</td>
                      <td>{formatMoney(item.receivedQuantity)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="admin-actions" style={{ marginTop: 12 }}>
              <button
                className="admin-btn small"
                type="button"
                onClick={() => setDetail(null)}
              >
                Đóng
              </button>
            </div>
          </div>
        )}

        {/* Tạo phiếu nhập mới */}
        <div className="admin-card">
          <h2>Tạo phiếu nhập kho mới</h2>

          {createError && <div className="admin-banner error">{createError}</div>}

          <form className="admin-form inventory-form-grid" onSubmit={handleCreate}>
            <div className="admin-field">
              <label htmlFor="import-sku">Mã SKU sản phẩm</label>
              <input
                id="import-sku"
                type="text"
                value={createForm.sku}
                maxLength={20}
                onChange={(e) => setCreateForm({ ...createForm, sku: e.target.value })}
                placeholder="VD: SP-001"
              />
            </div>
            <div className="admin-field">
              <label htmlFor="import-quantity">Số lượng nhập</label>
              <input
                id="import-quantity"
                type="number"
                min={1}
                step={1}
                value={createForm.quantity}
                onChange={(e) => setCreateForm({ ...createForm, quantity: e.target.value })}
                placeholder="VD: 50"
              />
            </div>
            <div className="admin-field">
              <label htmlFor="import-note">Ghi chú (tùy chọn)</label>
              <input
                id="import-note"
                type="text"
                value={createForm.note}
                maxLength={200}
                onChange={(e) => setCreateForm({ ...createForm, note: e.target.value })}
                placeholder="VD: Đơn hàng ngày 18/12"
              />
            </div>

            <div className="admin-actions inventory-form-actions">
              <button
                className="admin-btn primary"
                type="submit"
                disabled={createLoading}
              >
                {createLoading ? 'Đang tạo...' : 'Tạo phiếu nhập'}
              </button>
              <button
                className="admin-btn"
                type="button"
                onClick={resetCreateForm}
                disabled={createLoading}
              >
                Hủy
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
