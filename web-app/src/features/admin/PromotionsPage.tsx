import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError } from '../../services/apiClient';
import { useAuth } from '../../context/AuthContext';
import {
  createPromotion,
  deactivatePromotion,
  listPromotions,
  updatePromotion,
  type DiscountType,
  type Promotion,
  type PromotionInput,
  type PromotionStatus,
} from './promotionsApi';
import './admin.css';
import './promotions.css';

const PAGE_SIZE = 10;

interface FormState {
  code: string;
  name: string;
  description: string;
  discountType: DiscountType;
  discountValue: string;
  maxDiscountAmount: string;
  minOrderAmount: string;
  pointsCost: string;
  usageLimit: string;
  startDate: string;
  endDate: string;
  status: PromotionStatus;
}

const pad = (value: number) => String(value).padStart(2, '0');

const toLocalInput = (date: Date): string =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

const isoToLocalInput = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : toLocalInput(date);
};

const makeEmptyForm = (): FormState => {
  const now = new Date();
  const end = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);
  return {
    code: '',
    name: '',
    description: '',
    discountType: 'FIXED',
    discountValue: '',
    maxDiscountAmount: '',
    minOrderAmount: '0',
    pointsCost: '0',
    usageLimit: '',
    startDate: toLocalInput(now),
    endDate: toLocalInput(end),
    status: 'ACTIVE',
  };
};

const errorText = (err: unknown): string => {
  if (err instanceof ApiClientError) {
    const fieldMessage = err.fields ? Object.values(err.fields)[0] : null;
    return fieldMessage || err.message;
  }
  return err instanceof Error ? err.message : 'Có lỗi xảy ra.';
};

const formatMoney = (value: number | null | undefined): string =>
  value === null || value === undefined ? '—' : value.toLocaleString('vi-VN');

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

const formatDiscount = (promotion: Promotion): string =>
  promotion.discountType === 'PERCENT'
    ? `${promotion.discountValue}%`
    : `${formatMoney(promotion.discountValue)} đ`;

export const PromotionsPage: React.FC = () => {
  const { logout } = useAuth();
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<PromotionStatus | ''>('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(makeEmptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deactivatingId, setDeactivatingId] = useState<string | null>(null);

  const load = useCallback(
    async (targetPage: number, status: PromotionStatus | '') => {
      setLoading(true);
      setLoadError(null);
      try {
        const result = await listPromotions({
          status,
          page: targetPage,
          size: PAGE_SIZE,
        });
        setPromotions(result.items);
        setTotal(result.total);
        setPage(result.page);
      } catch (err) {
        setLoadError(errorText(err));
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    load(1, statusFilter);
  }, [load, statusFilter]);

  const resetForm = () => {
    setEditingId(null);
    setForm(makeEmptyForm());
    setFormError(null);
  };

  const startEdit = (promotion: Promotion) => {
    setEditingId(promotion.promotionId);
    setForm({
      code: promotion.code,
      name: promotion.name,
      description: promotion.description ?? '',
      discountType: promotion.discountType,
      discountValue: String(promotion.discountValue),
      maxDiscountAmount:
        promotion.maxDiscountAmount === null ? '' : String(promotion.maxDiscountAmount),
      minOrderAmount: String(promotion.minOrderAmount),
      pointsCost: String(promotion.pointsCost),
      usageLimit: promotion.usageLimit === null ? '' : String(promotion.usageLimit),
      startDate: isoToLocalInput(promotion.startDate),
      endDate: isoToLocalInput(promotion.endDate),
      status: promotion.status,
    });
    setFormError(null);
    setNotice(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setNotice(null);

    if (!form.code.trim()) {
      setFormError('Mã chương trình không được để trống.');
      return;
    }
    if (!form.name.trim()) {
      setFormError('Tên chương trình không được để trống.');
      return;
    }
    const discountValue = Number(form.discountValue);
    if (!Number.isFinite(discountValue) || discountValue <= 0) {
      setFormError('Giá trị giảm phải lớn hơn 0.');
      return;
    }
    if (form.discountType === 'PERCENT' && discountValue > 100) {
      setFormError('Giảm theo phần trăm không được vượt quá 100%.');
      return;
    }
    const start = new Date(form.startDate);
    const end = new Date(form.endDate);
    if (
      !form.startDate ||
      !form.endDate ||
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime()) ||
      end <= start
    ) {
      setFormError('Thời gian kết thúc phải sau thời gian bắt đầu.');
      return;
    }
    if (Number(form.minOrderAmount) < 0 || Number(form.pointsCost) < 0) {
      setFormError('Điều kiện đơn tối thiểu và điểm đổi không được âm.');
      return;
    }

    const payload: PromotionInput = {
      code: form.code.trim().toUpperCase(),
      name: form.name.trim(),
      description: form.description.trim(),
      discountType: form.discountType,
      discountValue: Math.round(discountValue),
      maxDiscountAmount:
        form.maxDiscountAmount.trim() === '' ? null : Math.round(Number(form.maxDiscountAmount)),
      minOrderAmount: Math.round(Number(form.minOrderAmount)),
      pointsCost: Math.round(Number(form.pointsCost)),
      usageLimit: form.usageLimit.trim() === '' ? null : Math.round(Number(form.usageLimit)),
      startDate: start.toISOString(),
      endDate: end.toISOString(),
      status: form.status,
    };

    setSaving(true);
    try {
      if (editingId) {
        await updatePromotion(editingId, payload);
        setNotice('Đã cập nhật chương trình khuyến mãi.');
      } else {
        await createPromotion(payload);
        setNotice('Đã thêm chương trình khuyến mãi.');
      }
      resetForm();
      await load(editingId ? page : 1, statusFilter);
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeactivate = async (promotion: Promotion) => {
    setNotice(null);
    setLoadError(null);
    const ok = window.confirm(
      `Tắt chương trình "${promotion.name}"? Chương trình sẽ không còn áp dụng cho POS.`
    );
    if (!ok) return;

    setDeactivatingId(promotion.promotionId);
    try {
      await deactivatePromotion(promotion.promotionId);
      setNotice(`Đã tắt chương trình "${promotion.name}".`);
      if (editingId === promotion.promotionId) resetForm();
      await load(page, statusFilter);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setDeactivatingId(null);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="admin-shell">
      <div className="admin-container">
        <div className="admin-topbar">
          <div>
            <h1>Khuyến mãi</h1>
            <p>Xem, thêm, sửa và tắt các chương trình khuyến mãi.</p>
          </div>
          <nav className="admin-nav">
            <Link className="admin-link" to="/admin/stores">
              Chi nhánh
            </Link>
            <Link className="admin-link" to="/catalog-inventory/products">
              Sản phẩm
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

        <div className="admin-card">
          <h2>{editingId ? 'Sửa chương trình khuyến mãi' : 'Thêm chương trình khuyến mãi'}</h2>
          {formError && <div className="admin-banner error">{formError}</div>}

          <form className="admin-form promo-form-grid" onSubmit={handleSubmit}>
            <div className="admin-field">
              <label htmlFor="promo-code">Mã chương trình</label>
              <input
                id="promo-code"
                type="text"
                value={form.code}
                maxLength={30}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                placeholder="VD: TET2027"
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="promo-name">Tên chương trình</label>
              <input
                id="promo-name"
                type="text"
                value={form.name}
                maxLength={120}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="VD: Giảm 20% cuối tuần"
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="promo-type">Loại giảm</label>
              <select
                id="promo-type"
                value={form.discountType}
                onChange={(e) =>
                  setForm({ ...form, discountType: e.target.value as DiscountType })
                }
                disabled={saving}
              >
                <option value="FIXED">Giảm số tiền (đ)</option>
                <option value="PERCENT">Giảm theo phần trăm (%)</option>
              </select>
            </div>
            <div className="admin-field">
              <label htmlFor="promo-value">
                Giá trị giảm ({form.discountType === 'PERCENT' ? '%' : 'đ'})
              </label>
              <input
                id="promo-value"
                type="number"
                min={0}
                step={1}
                value={form.discountValue}
                onChange={(e) => setForm({ ...form, discountValue: e.target.value })}
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="promo-max">Giảm tối đa (đ)</label>
              <input
                id="promo-max"
                type="number"
                min={0}
                step={1000}
                value={form.maxDiscountAmount}
                onChange={(e) => setForm({ ...form, maxDiscountAmount: e.target.value })}
                placeholder="Không bắt buộc"
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="promo-min-order">Đơn tối thiểu (đ)</label>
              <input
                id="promo-min-order"
                type="number"
                min={0}
                step={1000}
                value={form.minOrderAmount}
                onChange={(e) => setForm({ ...form, minOrderAmount: e.target.value })}
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="promo-points">Điểm đổi (điểm)</label>
              <input
                id="promo-points"
                type="number"
                min={0}
                step={1}
                value={form.pointsCost}
                onChange={(e) => setForm({ ...form, pointsCost: e.target.value })}
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="promo-limit">Giới hạn lượt dùng</label>
              <input
                id="promo-limit"
                type="number"
                min={0}
                step={1}
                value={form.usageLimit}
                onChange={(e) => setForm({ ...form, usageLimit: e.target.value })}
                placeholder="Không giới hạn"
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="promo-start">Bắt đầu</label>
              <input
                id="promo-start"
                type="datetime-local"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="promo-end">Kết thúc</label>
              <input
                id="promo-end"
                type="datetime-local"
                value={form.endDate}
                onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="promo-status">Trạng thái</label>
              <select
                id="promo-status"
                value={form.status}
                onChange={(e) =>
                  setForm({ ...form, status: e.target.value as PromotionStatus })
                }
                disabled={saving}
              >
                <option value="ACTIVE">Đang áp dụng</option>
                <option value="INACTIVE">Đã tắt</option>
              </select>
            </div>
            <div className="admin-field" style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="promo-desc">Mô tả</label>
              <textarea
                id="promo-desc"
                value={form.description}
                maxLength={300}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Không bắt buộc"
                disabled={saving}
              />
            </div>

            <div className="admin-actions promo-form-actions">
              <button className="admin-btn primary" type="submit" disabled={saving}>
                {saving ? 'Đang lưu...' : editingId ? 'Lưu thay đổi' : 'Thêm chương trình'}
              </button>
              {editingId && (
                <button className="admin-btn" type="button" onClick={resetForm} disabled={saving}>
                  Hủy sửa
                </button>
              )}
            </div>
          </form>
        </div>

        <div className="admin-card">
          <h2>Danh sách chương trình khuyến mãi</h2>

          <div className="promo-filters">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as PromotionStatus | '')}
              aria-label="Lọc theo trạng thái"
            >
              <option value="">Tất cả trạng thái</option>
              <option value="ACTIVE">Đang áp dụng</option>
              <option value="INACTIVE">Đã tắt</option>
            </select>
          </div>

          {loading ? (
            <div className="admin-empty">Đang tải danh sách...</div>
          ) : loadError && promotions.length === 0 ? (
            <div className="admin-empty">Chưa tải được dữ liệu khuyến mãi.</div>
          ) : promotions.length === 0 ? (
            <div className="admin-empty">Không có chương trình khuyến mãi nào.</div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Mã</th>
                    <th>Tên</th>
                    <th>Giảm</th>
                    <th>Đơn tối thiểu</th>
                    <th>Điểm đổi</th>
                    <th>Thời gian</th>
                    <th>Lượt dùng</th>
                    <th>Trạng thái</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {promotions.map((promotion) => (
                    <tr key={promotion.promotionId}>
                      <td>{promotion.code}</td>
                      <td>
                        {promotion.name}
                        {promotion.description && (
                          <div className="admin-empty" style={{ padding: 0, fontSize: 12 }}>
                            {promotion.description}
                          </div>
                        )}
                      </td>
                      <td>
                        {formatDiscount(promotion)}
                        {promotion.maxDiscountAmount !== null && (
                          <div className="admin-empty" style={{ padding: 0, fontSize: 12 }}>
                            Tối đa {formatMoney(promotion.maxDiscountAmount)} đ
                          </div>
                        )}
                      </td>
                      <td>{formatMoney(promotion.minOrderAmount)} đ</td>
                      <td>{promotion.pointsCost}</td>
                      <td>
                        {formatDateTime(promotion.startDate)}
                        <br />
                        → {formatDateTime(promotion.endDate)}
                      </td>
                      <td>
                        {promotion.usedCount}
                        {promotion.usageLimit !== null ? ` / ${promotion.usageLimit}` : ''}
                      </td>
                      <td>
                        <span
                          className={
                            promotion.status === 'ACTIVE' ? 'admin-badge' : 'admin-badge inactive'
                          }
                        >
                          {promotion.status === 'ACTIVE' ? 'Đang áp dụng' : 'Đã tắt'}
                        </span>
                      </td>
                      <td>
                        <div className="admin-actions">
                          <button
                            className="admin-btn small"
                            type="button"
                            onClick={() => startEdit(promotion)}
                            disabled={saving || deactivatingId === promotion.promotionId}
                          >
                            Sửa
                          </button>
                          <button
                            className="admin-btn small danger"
                            type="button"
                            onClick={() => handleDeactivate(promotion)}
                            disabled={
                              promotion.status !== 'ACTIVE' ||
                              deactivatingId === promotion.promotionId
                            }
                          >
                            {deactivatingId === promotion.promotionId ? 'Đang tắt...' : 'Tắt'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="promo-pager">
            <span>
              Tổng {total} chương trình · Trang {page}/{totalPages}
            </span>
            <div className="admin-actions">
              <button
                className="admin-btn small"
                type="button"
                onClick={() => load(page - 1, statusFilter)}
                disabled={loading || page <= 1}
              >
                ← Trang trước
              </button>
              <button
                className="admin-btn small"
                type="button"
                onClick={() => load(page + 1, statusFilter)}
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
