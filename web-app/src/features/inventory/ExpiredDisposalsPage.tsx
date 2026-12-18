import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError } from '../../services/apiClient';
import { useAuth } from '../../context/AuthContext';
import {
  createExpiredDisposal,
  listExpiredDisposals,
  listExpiryLots,
  type ExpiredDisposal,
  type ExpiryLot,
} from './expiredDisposalsApi';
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

export const ExpiredDisposalsPage: React.FC = () => {
  const { user, logout } = useAuth();
  const branchId = user?.storeId ?? 'b1';

  const [expiryLots, setExpiryLots] = useState<ExpiryLot[]>([]);
  const [expiredDisposals, setExpiredDisposals] = useState<ExpiredDisposal[]>([]);
  const [loadingLots, setLoadingLots] = useState(true);
  const [loadingDisposals, setLoadingDisposals] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'ALL' | 'EXPIRED' | 'UPCOMING'>('ALL');
  const [totalLots, setTotalLots] = useState(0);
  const [totalDisposals, setTotalDisposals] = useState(0);
  const [disposalsPage, setDisposalsPage] = useState(1);

  // Form tạo phiếu hủy hàng.
  const [createForm, setCreateForm] = useState({
    sku: '',
    lotId: '',
    quantity: '',
    note: '',
    evidenceBase64: '',
  });
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const loadExpiryLots = useCallback(async () => {
    setLoadingLots(true);
    setLoadError(null);
    try {
      const lots = await listExpiryLots(branchId, undefined, statusFilter);
      setExpiryLots(lots);
      setTotalLots(lots.length);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setLoadingLots(false);
    }
  }, [branchId, statusFilter]);

  const loadExpiredDisposals = useCallback(async () => {
    setLoadingDisposals(true);
    setLoadError(null);
    try {
      const result = await listExpiredDisposals(branchId, PAGE_SIZE, (disposalsPage - 1) * PAGE_SIZE);
      setExpiredDisposals(result);
      setTotalDisposals(result.length);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setLoadingDisposals(false);
    }
  }, [branchId, disposalsPage]);

  useEffect(() => {
    loadExpiryLots();
  }, [loadExpiryLots]);

  useEffect(() => {
    loadExpiredDisposals();
  }, [loadExpiredDisposals]);

  const resetCreateForm = () => {
    setCreateForm({ sku: '', lotId: '', quantity: '', note: '', evidenceBase64: '' });
    setCreateError(null);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setNotice(null);

    const sku = createForm.sku.trim();
    const lotId = createForm.lotId.trim() || undefined;
    const quantityText = createForm.quantity.trim();
    const note = createForm.note.trim() || null;
    const evidenceBase64 = createForm.evidenceBase64.trim();

    if (!sku) {
      setCreateError('Mã SKU không được để trống.');
      return;
    }
    if (!quantityText || Number.isNaN(Number(quantityText)) || Number(quantityText) <= 0) {
      setCreateError('Số lượng hủy phải là số nguyên lớn hơn 0.');
      return;
    }
    if (evidenceBase64) {
      // Minh chứng là ảnh base64 — giả lập 1 ảnh đơn giản cho demo.
      // Trong thực tế, ảnh sẽ được chụp qua thiết bị; mục đich demo ta dùng ảnh nền trống.
    }

    setCreateLoading(true);
    try {
      await createExpiredDisposal({
        branchId,
        sku,
        lotId,
        quantity: Number(quantityText),
        note: note || undefined,
        evidence: evidenceBase64
          ? [
              {
                mimeType: 'image/png',
                dataBase64: evidenceBase64,
                fileName: 'evidence-1.png',
              },
            ]
          : [],
      });
      setNotice('Đã tạo phiếu hủy hàng hết hạn.');
      resetCreateForm();
      await loadExpiredDisposals();
      await loadExpiryLots();
    } catch (err) {
      setCreateError(errorText(err));
    } finally {
      setCreateLoading(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(totalDisposals / PAGE_SIZE));

  return (
    <div className="admin-shell">
      <div className="admin-container">
        <div className="admin-topbar">
          <div>
            <h1>Hàng hết hạn</h1>
            <p>Xem lô sắp hết hạn, phiếu hủy hàng hết hạn và ghi nhận hủy.</p>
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

        {/* Lô sắp hết hạn */}
        <div className="admin-card">
          <h2>
            Lô sắp hết hạn ({statusFilter === 'ALL' ? 'Tất cả' : statusFilter === 'EXPIRED' ? 'Đã hết hạn' : 'Sắp hết hạn'})
          </h2>
          <div className="admin-actions" style={{ marginBottom: 12 }}>
            <button
              className={`admin-btn small ${statusFilter === 'ALL' ? 'primary' : ''}`}
              type="button"
              onClick={() => setStatusFilter('ALL')}
            >
              Tất cả
            </button>
            <button
              className={`admin-btn small ${statusFilter === 'EXPIRED' ? 'primary' : ''}`}
              type="button"
              onClick={() => setStatusFilter('EXPIRED')}
            >
              Đã hết hạn
            </button>
            <button
              className={`admin-btn small ${statusFilter === 'UPCOMING' ? 'primary' : ''}`}
              type="button"
              onClick={() => setStatusFilter('UPCOMING')}
            >
              Sắp hết hạn
            </button>
          </div>

          {loadingLots ? (
            <div className="admin-empty">Đang tải danh sách lô...</div>
          ) : expiryLots.length === 0 ? (
            <div className="admin-empty">Không có lô nào (trạng thái đã chọn).</div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Mã lô / nguồn</th>
                    <th>SKU</th>
                    <th>Tên sản phẩm</th>
                    <th>Đơn vị</th>
                    <th>Tồn lượng</th>
                    <th>Hạn sử dụng</th>
                    <th>Tình trạng</th>
                    <th>Còn lại</th>
                  </tr>
                </thead>
                <tbody>
                  {expiryLots.map((lot) => (
                    <tr key={lot.id}>
                      <td>{lot.sourceReceiptCode ?? lot.id}</td>
                      <td>{lot.sku}</td>
                      <td>{lot.productName}</td>
                      <td>{lot.unit}</td>
                      <td>{formatMoney(lot.remainingQuantity)}</td>
                      <td>{lot.expiryDate ? new Date(lot.expiryDate).toLocaleDateString('vi-VN') : '—'}</td>
                      <td>
                        <span
                          className={lot.expiryDate && new Date(lot.expiryDate) < new Date() ? 'admin-badge' : 'admin-badge inactive'}
                        >
                          {lot.expiryDate && new Date(lot.expiryDate) < new Date() ? 'Đã hết hạn' : 'Sắp hết hạn'}
                        </span>
                      </td>
                      <td>{lot.remainingQuantity}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Danh sách phiếu hủy hàng hết hạn */}
        <div className="admin-card">
          <h2>Phiếu hủy hàng hết hạn</h2>

          <div className="inventory-pager" style={{ marginBottom: 12 }}>
            <span>Tổng {totalDisposals} phiếu</span>
          </div>

          {loadingDisposals ? (
            <div className="admin-empty">Đang tải danh sách...</div>
          ) : expiredDisposals.length === 0 ? (
            <div className="admin-empty">Không có phiếu hủy hàng hết hạn.</div>
          ) : (
            <>
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Mã phiếu</th>
                      <th>SKU</th>
                      <th>Sản phẩm</th>
                      <th>Số lượng</th>
                      <th>Đơn vị</th>
                      <th>Hạn (nếu có)</th>
                      <th>Người tạo</th>
                      <th>Ảnh minh chứng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expiredDisposals.map((d) => (
                      <tr key={d.id}>
                        <td>{d.code}</td>
                        <td>{d.sku}</td>
                        <td>{d.productName}</td>
                        <td>{formatMoney(d.quantity)}</td>
                        <td>{d.unit}</td>
                        <td>{d.expiryDate ? new Date(d.expiryDate).toLocaleDateString('vi-VN') : '—'}</td>
                        <td>{d.createdByName}</td>
                        <td>{d.evidenceCount > 0 ? `${d.evidenceCount} ảnh` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="inventory-pager">
                <span>Trang {disposalsPage}/{totalPages}</span>
                <div className="admin-actions">
                  <button
                    className="admin-btn small"
                    type="button"
                    onClick={() => setDisposalsPage((p) => Math.max(1, p - 1))}
                    disabled={loadingDisposals || disposalsPage <= 1}
                  >
                    ← Trang trước
                  </button>
                  <button
                    className="admin-btn small"
                    type="button"
                    onClick={() => setDisposalsPage((p) => Math.min(totalPages, p + 1))}
                    disabled={loadingDisposals || disposalsPage >= totalPages}
                  >
                    Trang sau →
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Tạo phiếu hủy hàng mới */}
        <div className="admin-card">
          <h2>Tạo phiếu hủy hàng hết hạn</h2>

          {createError && <div className="admin-banner error">{createError}</div>}

          <form className="admin-form inventory-form-grid" onSubmit={handleCreate}>
            <div className="admin-field">
              <label htmlFor="disposal-sku">Mã SKU sản phẩm</label>
              <input
                id="disposal-sku"
                type="text"
                value={createForm.sku}
                maxLength={20}
                onChange={(e) => setCreateForm({ ...createForm, sku: e.target.value })}
                placeholder="VD: SP-001"
              />
            </div>
            <div className="admin-field">
              <label htmlFor="disposal-lotId">Lô (tùy chọn)</label>
              <input
                id="disposal-lotId"
                type="text"
                value={createForm.lotId}
                maxLength={50}
                onChange={(e) => setCreateForm({ ...createForm, lotId: e.target.value })}
                placeholder="VD: L-001 (nếu không điền sẽ trừ dần các lô)"
              />
              <small style={{ color: 'var(--muted)', display: 'block' }}>
                Nếu không chọn lô, hệ thống sẽ trừ dần từng lô theo hạn.
              </small>
            </div>
            <div className="admin-field">
              <label htmlFor="disposal-quantity">Số lượng hủy</label>
              <input
                id="disposal-quantity"
                type="number"
                min={1}
                step={1}
                value={createForm.quantity}
                onChange={(e) => setCreateForm({ ...createForm, quantity: e.target.value })}
                placeholder="VD: 10"
              />
            </div>
            <div className="admin-field">
              <label htmlFor="disposal-note">Ghi chú (tùy chọn)</label>
              <input
                id="disposal-note"
                type="text"
                value={createForm.note}
                maxLength={200}
                onChange={(e) => setCreateForm({ ...createForm, note: e.target.value })}
                placeholder="VD: Hàng hỏng, vỡ hộp"
              />
            </div>
            <div className="admin-field">
              <label htmlFor="disposal-evidence">Ảnh minh chứng (base64, tùy chọn)</label>
              <textarea
                id="disposal-evidence"
                rows={3}
                value={createForm.evidenceBase64}
                onChange={(e) => setCreateForm({ ...createForm, evidenceBase64: e.target.value })}
                placeholder="Dữ liệu ảnh base64 (có thể để trống)"
              />
              <small style={{ color: 'var(--muted)', display: 'block' }}>
                Trong thực tế, ảnh được chụp qua thiết bị. Để trống nếu không cần.
              </small>
            </div>

            <div className="admin-actions inventory-form-actions">
              <button
                className="admin-btn primary"
                type="submit"
                disabled={createLoading}
              >
                {createLoading ? 'Đang tạo...' : 'Tạo phiếu hủy'}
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
