import React, { useCallback, useEffect, useState } from 'react';
import { AppLayout } from '../../components/AppLayout';
import { useAuth } from '../../context/AuthContext';
import { ApiClientError } from '../../services/apiClient';
import { listStores, type Store } from '../admin/storesApi';
import type { StoreInventoryItem } from '../pos/types';
import { listBranchInventories } from './inventoriesApi';
import {
  createExpiredDisposal,
  getDisposalEvidence,
  listExpiredDisposals,
  listExpiryLots,
  type DisposalEvidenceFile,
  type ExpiredDisposal,
  type ExpiryLot,
} from './expiredDisposalsApi';
import '../admin/admin.css';
import './inventory.css';

const PAGE_SIZE = 20;
const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

interface UploadedEvidenceItem {
  id: string;
  fileName: string;
  mimeType: string;
  dataBase64: string;
  previewUrl: string;
}

const formatMoney = (value: number | null | undefined): string =>
  value === null || value === undefined ? '—' : value.toLocaleString('vi-VN');

const getTodayLocalDateKey = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

/** Khớp quy tắc Backend (isExpiryDatePastToday: expiry_date < CAST(GETDATE() AS date)). */
const isLotExpired = (expiryDate: string | null | undefined): boolean =>
  !!expiryDate && expiryDate.slice(0, 10) < getTodayLocalDateKey();

const formatDateOnly = (value: string | null | undefined): string => {
  if (!value) return '—';
  const ymd = value.slice(0, 10);
  const parts = ymd.split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : value;
};

const errorText = (err: unknown): string => {
  if (err instanceof ApiClientError) {
    const fieldMessage = err.fields ? Object.values(err.fields)[0] : null;
    return fieldMessage || err.message;
  }
  return err instanceof Error ? err.message : 'Có lỗi xảy ra.';
};

const readFileAsEvidence = (file: File): Promise<UploadedEvidenceItem> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      resolve({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        fileName: file.name,
        mimeType: file.type,
        dataBase64: base64,
        previewUrl: dataUrl,
      });
    };
    reader.onerror = () => reject(new Error(`Không đọc được file "${file.name}".`));
    reader.readAsDataURL(file);
  });

export const ExpiredDisposalsPage: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  const [stores, setStores] = useState<Store[]>([]);
  const [branchId, setBranchId] = useState<string>(user?.storeId ?? '');
  const [branchInventory, setBranchInventory] = useState<StoreInventoryItem[]>([]);

  const [expiryLots, setExpiryLots] = useState<ExpiryLot[]>([]);
  const [expiredDisposals, setExpiredDisposals] = useState<ExpiredDisposal[]>([]);
  const [loadingLots, setLoadingLots] = useState(true);
  const [loadingDisposals, setLoadingDisposals] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'ALL' | 'EXPIRED' | 'UPCOMING'>('ALL');
  const [disposalsPage, setDisposalsPage] = useState(1);

  // Form tạo phiếu hủy hàng (upload ảnh FileReader)
  const [sku, setSku] = useState('');
  const [lotId, setLotId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [note, setNote] = useState('');
  const [evidenceFiles, setEvidenceFiles] = useState<UploadedEvidenceItem[]>([]);
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Modal xem ảnh minh chứng (GET /api/v1/inventories/expired-disposals/:id/evidence)
  const [viewingDisposal, setViewingDisposal] = useState<ExpiredDisposal | null>(null);
  const [evidenceList, setEvidenceList] = useState<DisposalEvidenceFile[]>([]);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);

  useEffect(() => {
    listStores()
      .then((list) => {
        setStores(list);
        if (!branchId) {
          const initial = user?.storeId || list.find((s) => s.isMainBranch)?.id || list[0]?.id || '';
          setBranchId(initial);
        }
      })
      .catch(() => setStores([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.storeId]);

  useEffect(() => {
    if (!branchId) {
      setBranchInventory([]);
      return;
    }
    listBranchInventories({ storeId: branchId, size: 100 })
      .then((res) => setBranchInventory(res.items.filter((i) => i.quantity > 0)))
      .catch(() => setBranchInventory([]));
  }, [branchId]);

  const loadExpiryLots = useCallback(async () => {
    if (!branchId && isAdmin) return;
    setLoadingLots(true);
    setLoadError(null);
    try {
      const lots = await listExpiryLots(branchId || undefined, undefined, statusFilter);
      setExpiryLots(lots);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setLoadingLots(false);
    }
  }, [branchId, isAdmin, statusFilter]);

  const loadExpiredDisposals = useCallback(async () => {
    if (!branchId && isAdmin) return;
    setLoadingDisposals(true);
    setLoadError(null);
    try {
      const result = await listExpiredDisposals(
        branchId || undefined,
        PAGE_SIZE,
        (disposalsPage - 1) * PAGE_SIZE
      );
      setExpiredDisposals(result);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setLoadingDisposals(false);
    }
  }, [branchId, isAdmin, disposalsPage]);

  useEffect(() => {
    void loadExpiryLots();
  }, [loadExpiryLots]);

  useEffect(() => {
    void loadExpiredDisposals();
  }, [loadExpiredDisposals]);

  const resetCreateForm = () => {
    setSku('');
    setLotId('');
    setQuantity('');
    setNote('');
    setEvidenceFiles([]);
    setCreateError(null);
  };

  const handleSelectLot = (lot: ExpiryLot) => {
    if (!isLotExpired(lot.expiryDate)) {
      setCreateError('Chỉ được chọn hủy trực tiếp các lô đã quá hạn sử dụng.');
      return;
    }
    setSku(lot.sku);
    setLotId(lot.id);
    setQuantity(String(lot.remainingQuantity));
    setCreateError(null);
    setNotice(`Đã chọn lô ${lot.sourceReceiptCode ?? lot.id} (${lot.productName}) để lập phiếu hủy.`);
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (selected.length === 0) return;
    setCreateError(null);

    const remainingSlots = 5 - evidenceFiles.length;
    if (remainingSlots <= 0) {
      setCreateError('Mỗi phiếu hủy tối đa 5 ảnh minh chứng.');
      return;
    }

    const validFiles = selected.slice(0, remainingSlots);
    const added: UploadedEvidenceItem[] = [];
    for (const file of validFiles) {
      if (!ALLOWED_MIME_TYPES.includes(file.type)) {
        setCreateError(`File "${file.name}" không hợp lệ. Chỉ hỗ trợ JPG, PNG hoặc WebP.`);
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        setCreateError(`File "${file.name}" vượt quá giới hạn 10 MB.`);
        return;
      }
      try {
        added.push(await readFileAsEvidence(file));
      } catch (err) {
        setCreateError(errorText(err));
        return;
      }
    }

    setEvidenceFiles((prev) => [...prev, ...added]);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setNotice(null);

    const activeBranch = isAdmin ? branchId : user?.storeId || branchId;
    if (!activeBranch) return setCreateError('Vui lòng chọn chi nhánh.');
    if (!sku.trim()) return setCreateError('Vui lòng chọn sản phẩm (SKU) cần hủy.');

    const qtyNum = Math.floor(Number(quantity));
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      return setCreateError('Số lượng hủy phải là số nguyên lớn hơn 0.');
    }
    if (evidenceFiles.length === 0) {
      return setCreateError('Cần tải lên từ 1 đến 5 ảnh minh chứng trước khi lập phiếu hủy.');
    }

    setCreateLoading(true);
    try {
      await createExpiredDisposal({
        branchId: activeBranch,
        sku: sku.trim(),
        lotId: lotId.trim() || undefined,
        quantity: qtyNum,
        note: note.trim() || undefined,
        evidence: evidenceFiles.map((f) => ({
          mimeType: f.mimeType,
          dataBase64: f.dataBase64,
          fileName: f.fileName,
        })),
      });
      setNotice('Đã ghi nhận phiếu hủy hàng hết hạn và trừ tồn kho.');
      resetCreateForm();
      await Promise.all([loadExpiredDisposals(), loadExpiryLots()]);
    } catch (err) {
      setCreateError(errorText(err));
    } finally {
      setCreateLoading(false);
    }
  };

  const openEvidenceModal = async (disposal: ExpiredDisposal) => {
    setViewingDisposal(disposal);
    setEvidenceList([]);
    setEvidenceError(null);
    setEvidenceLoading(true);
    try {
      setEvidenceList(await getDisposalEvidence(disposal.id));
    } catch (err) {
      setEvidenceError(errorText(err));
    } finally {
      setEvidenceLoading(false);
    }
  };

  const currentStoreName =
    stores.find((s) => s.id === branchId)?.name ?? user?.storeName ?? branchId;

  return (
    <AppLayout
      title="Hàng hết hạn & Hủy hàng"
      subtitle="Theo dõi lô sắp/đã hết hạn, ghi nhận hủy hàng kèm ảnh minh chứng upload trực tiếp và đối soát chứng từ."
      actions={
        isAdmin ? (
          <select
            value={branchId}
            onChange={(e) => {
              setBranchId(e.target.value);
              setDisposalsPage(1);
              resetCreateForm();
            }}
            aria-label="Chọn chi nhánh"
            style={{
              padding: '8px 12px',
              borderRadius: 8,
              border: '1px solid var(--border-strong)',
              background: '#ffffff',
              fontWeight: 600,
            }}
          >
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.id})
              </option>
            ))}
          </select>
        ) : (
          <span className="admin-badge info">{currentStoreName}</span>
        )
      }
    >
      {notice && <div className="admin-banner success">{notice}</div>}
      {loadError && <div className="admin-banner error">{loadError}</div>}

      {/* Lô sắp hết hạn / đã hết hạn */}
      <div className="admin-card">
        <div className="admin-card-head">
          <h2>Lô hàng theo hạn sử dụng — {currentStoreName} ({expiryLots.length})</h2>
          <div className="admin-actions">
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
        </div>

        {loadingLots ? (
          <div className="admin-empty">Đang tải danh sách lô...</div>
        ) : expiryLots.length === 0 ? (
          <div className="admin-empty">Không có lô hàng nào thuộc bộ lọc đã chọn.</div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Mã lô / nguồn</th>
                  <th>SKU</th>
                  <th>Tên sản phẩm</th>
                  <th>Còn lại</th>
                  <th>Hạn sử dụng</th>
                  <th>Tình trạng</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {expiryLots.map((lot) => {
                  const expired = isLotExpired(lot.expiryDate);
                  return (
                    <tr key={lot.id}>
                      <td>{lot.sourceReceiptCode ?? lot.id}</td>
                      <td>
                        <strong>{lot.sku}</strong>
                      </td>
                      <td>{lot.productName}</td>
                      <td>
                        <strong>
                          {formatMoney(lot.remainingQuantity)} {lot.unit}
                        </strong>
                      </td>
                      <td>{formatDateOnly(lot.expiryDate)}</td>
                      <td>
                        <span className={expired ? 'admin-badge danger' : 'admin-badge warning'}>
                          {expired ? 'Đã hết hạn' : 'Sắp hết hạn'}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="admin-btn small"
                          onClick={() => handleSelectLot(lot)}
                          disabled={!expired}
                          title={
                            expired
                              ? 'Chọn lô đã hết hạn để lập phiếu hủy'
                              : 'Lô chưa quá hạn sử dụng — không thể chọn hủy theo mã lô'
                          }
                        >
                          Chọn hủy
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Form tạo phiếu hủy hàng hết hạn (upload file ảnh bằng FileReader) */}
      <div className="admin-card">
        <h2>Tạo phiếu hủy hàng hết hạn — {currentStoreName}</h2>
        {createError && <div className="admin-banner error">{createError}</div>}

        <form className="admin-form inventory-form-grid" onSubmit={handleCreate}>
          <div className="admin-field">
            <label htmlFor="disposal-sku">Sản phẩm (SKU)</label>
            <select
              id="disposal-sku"
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              disabled={createLoading}
            >
              <option value="">-- Chọn sản phẩm trong kho --</option>
              {branchInventory.map((inv) => (
                <option key={inv.sku} value={inv.sku}>
                  {inv.sku} — {inv.name} (Tồn: {inv.quantity} {inv.unit})
                </option>
              ))}
            </select>
          </div>

          <div className="admin-field">
            <label htmlFor="disposal-lotId">Mã lô (tùy chọn)</label>
            <input
              id="disposal-lotId"
              type="text"
              value={lotId}
              maxLength={50}
              onChange={(e) => setLotId(e.target.value)}
              placeholder="Để trống sẽ tự trừ từ lô hết hạn gần nhất"
              disabled={createLoading}
            />
          </div>

          <div className="admin-field">
            <label htmlFor="disposal-quantity">Số lượng hủy</label>
            <input
              id="disposal-quantity"
              type="number"
              min={1}
              step={1}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              placeholder="VD: 5"
              disabled={createLoading}
            />
          </div>

          <div className="admin-field">
            <label htmlFor="disposal-note">Ghi chú (tùy chọn)</label>
            <input
              id="disposal-note"
              type="text"
              value={note}
              maxLength={300}
              onChange={(e) => setNote(e.target.value)}
              placeholder="VD: Hàng hết hạn sử dụng / hư hỏng"
              disabled={createLoading}
            />
          </div>

          <div className="admin-field" style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="disposal-evidence-files">
              Ảnh minh chứng (bắt buộc 1–5 ảnh JPG / PNG / WebP, tối đa 10 MB/ảnh)
            </label>
            <input
              id="disposal-evidence-files"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              onChange={(e) => void handleFilesSelected(e)}
              disabled={createLoading || evidenceFiles.length >= 5}
            />
            {evidenceFiles.length > 0 && (
              <div className="evidence-grid" style={{ marginTop: 10 }}>
                {evidenceFiles.map((file) => (
                  <div className="evidence-tile" key={file.id}>
                    <img src={file.previewUrl} alt={file.fileName} />
                    <div className="evidence-tile-meta">
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={file.fileName}
                      >
                        {file.fileName}
                      </span>
                      <button
                        type="button"
                        className="admin-btn small danger"
                        onClick={() =>
                          setEvidenceFiles((prev) => prev.filter((item) => item.id !== file.id))
                        }
                      >
                        Xóa
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="admin-actions inventory-form-actions">
            <button className="admin-btn primary" type="submit" disabled={createLoading}>
              {createLoading ? 'Đang ghi nhận...' : 'Tạo phiếu hủy hàng'}
            </button>
            <button
              className="admin-btn"
              type="button"
              onClick={resetCreateForm}
              disabled={createLoading}
            >
              Làm trống
            </button>
          </div>
        </form>
      </div>

      {/* Danh sách phiếu hủy hàng hết hạn */}
      <div className="admin-card">
        <h2>Lịch sử phiếu hủy hàng hết hạn ({expiredDisposals.length})</h2>

        {loadingDisposals ? (
          <div className="admin-empty">Đang tải lịch sử phiếu hủy...</div>
        ) : expiredDisposals.length === 0 ? (
          <div className="admin-empty">Chưa có phiếu hủy hàng hết hạn nào.</div>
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
                    <th>Hạn sử dụng</th>
                    <th>Người tạo</th>
                    <th>Ngày tạo</th>
                    <th>Minh chứng</th>
                  </tr>
                </thead>
                <tbody>
                  {expiredDisposals.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <strong>{d.code}</strong>
                      </td>
                      <td>{d.sku}</td>
                      <td>
                        {d.productName}
                        {d.note && <div className="admin-muted">{d.note}</div>}
                      </td>
                      <td>
                        <strong>
                          {formatMoney(d.quantity)} {d.unit}
                        </strong>
                      </td>
                      <td>{formatDateOnly(d.expiryDate)}</td>
                      <td>{d.createdByName}</td>
                      <td>{new Date(d.createdAt).toLocaleString('vi-VN')}</td>
                      <td>
                        {d.evidenceCount > 0 ? (
                          <button
                            type="button"
                            className="admin-btn small"
                            onClick={() => void openEvidenceModal(d)}
                          >
                            Xem ảnh minh chứng ({d.evidenceCount})
                          </button>
                        ) : (
                          <span className="admin-muted">Không có</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="inventory-pager">
              <span>Trang {disposalsPage}</span>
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
                  onClick={() => setDisposalsPage((p) => p + 1)}
                  disabled={loadingDisposals || expiredDisposals.length < PAGE_SIZE}
                >
                  Trang sau →
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Modal: Xem ảnh minh chứng phiếu hủy */}
      {viewingDisposal && (
        <div className="modal-backdrop" onClick={() => setViewingDisposal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>
                Ảnh minh chứng — Phiếu {viewingDisposal.code} ({viewingDisposal.productName})
              </h3>
              <button
                type="button"
                className="admin-btn small"
                onClick={() => setViewingDisposal(null)}
              >
                Đóng
              </button>
            </div>
            {evidenceError && <div className="admin-banner error">{evidenceError}</div>}
            {evidenceLoading ? (
              <div className="admin-empty">Đang tải ảnh minh chứng...</div>
            ) : evidenceList.length === 0 ? (
              <div className="admin-empty">Không có ảnh minh chứng nào cho phiếu này.</div>
            ) : (
              <div className="evidence-grid">
                {evidenceList.map((ev) => (
                  <div className="evidence-tile" key={ev.id}>
                    <img
                      src={`data:${ev.mimeType};base64,${ev.dataBase64}`}
                      alt={ev.fileName}
                    />
                    <div className="evidence-tile-meta">
                      <span title={ev.fileName}>{ev.fileName}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </AppLayout>
  );
};
