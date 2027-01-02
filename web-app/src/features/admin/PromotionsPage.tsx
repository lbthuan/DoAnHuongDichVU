import React, { useCallback, useEffect, useState } from 'react';
import { AppLayout } from '../../components/AppLayout';
import { ApiClientError } from '../../services/apiClient';
import {
  createPromotion,
  deactivatePromotion,
  getLoyaltyConfig,
  listPromotions,
  updateLoyaltyConfig,
  updatePromotion,
  type DiscountType,
  type LoyaltyConfig,
  type Promotion,
  type PromotionInput,
  type PromotionStatus,
} from './promotionsApi';
import './admin.css';
import './promotions.css';
import './reports.css';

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
  const [activeTab, setActiveTab] = useState<'promotions' | 'loyalty'>('promotions');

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

  // Cấu hình Loyalty (FR-LY-04)
  const [loyaltyConfig, setLoyaltyConfig] = useState<LoyaltyConfig | null>(null);
  const [loyaltyForm, setLoyaltyForm] = useState({
    pointsPerAmount: '10000',
    silverThreshold: '100',
    goldThreshold: '500',
    platinumThreshold: '1500',
  });
  const [loyaltyLoading, setLoyaltyLoading] = useState(false);
  const [loyaltySaving, setLoyaltySaving] = useState(false);
  const [loyaltyError, setLoyaltyError] = useState<string | null>(null);
  const [loyaltyNotice, setLoyaltyNotice] = useState<string | null>(null);

  const load = useCallback(async (targetPage: number, status: PromotionStatus | '') => {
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
  }, []);

  const loadLoyaltyConfig = useCallback(async () => {
    setLoyaltyLoading(true);
    setLoyaltyError(null);
    try {
      const cfg = await getLoyaltyConfig();
      setLoyaltyConfig(cfg);
      setLoyaltyForm({
        pointsPerAmount: String(cfg.pointsPerAmount),
        silverThreshold: String(cfg.silverThreshold),
        goldThreshold: String(cfg.goldThreshold),
        platinumThreshold: String(cfg.platinumThreshold),
      });
    } catch (err) {
      setLoyaltyError(errorText(err));
    } finally {
      setLoyaltyLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(1, statusFilter);
  }, [load, statusFilter]);

  useEffect(() => {
    void loadLoyaltyConfig();
  }, [loadLoyaltyConfig]);

  const resetForm = () => {
    setEditingId(null);
    setForm(makeEmptyForm());
    setFormError(null);
  };

  const startEdit = (promotion: Promotion) => {
    setActiveTab('promotions');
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

    if (!form.code.trim()) return setFormError('Mã chương trình không được để trống.');
    if (!form.name.trim()) return setFormError('Tên chương trình không được để trống.');
    const discountValue = Number(form.discountValue);
    if (!Number.isFinite(discountValue) || discountValue <= 0) {
      return setFormError('Giá trị giảm phải lớn hơn 0.');
    }
    if (form.discountType === 'PERCENT' && discountValue > 100) {
      return setFormError('Giảm theo phần trăm không được vượt quá 100%.');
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
      return setFormError('Thời gian kết thúc phải sau thời gian bắt đầu.');
    }
    if (Number(form.minOrderAmount) < 0 || Number(form.pointsCost) < 0) {
      return setFormError('Điều kiện đơn tối thiểu và điểm đổi không được âm.');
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

  const handleSaveLoyaltyConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoyaltyError(null);
    setLoyaltyNotice(null);

    const pointsPerAmount = Math.floor(Number(loyaltyForm.pointsPerAmount));
    const silverThreshold = Math.floor(Number(loyaltyForm.silverThreshold));
    const goldThreshold = Math.floor(Number(loyaltyForm.goldThreshold));
    const platinumThreshold = Math.floor(Number(loyaltyForm.platinumThreshold));

    if (!Number.isFinite(pointsPerAmount) || pointsPerAmount <= 0) {
      return setLoyaltyError('Tỷ lệ quy đổi điểm (pointsPerAmount) phải lớn hơn 0.');
    }
    if (
      !Number.isFinite(silverThreshold) ||
      !Number.isFinite(goldThreshold) ||
      !Number.isFinite(platinumThreshold) ||
      silverThreshold < 0 ||
      goldThreshold <= silverThreshold ||
      platinumThreshold <= goldThreshold
    ) {
      return setLoyaltyError('Ngưỡng nâng hạng thẻ phải thỏa mãn: 0 ≤ SILVER < GOLD < PLATINUM.');
    }

    setLoyaltySaving(true);
    try {
      const updated = await updateLoyaltyConfig({
        pointsPerAmount,
        silverThreshold,
        goldThreshold,
        platinumThreshold,
      });
      setLoyaltyConfig(updated);
      setLoyaltyNotice('Đã lưu cấu hình quy đổi điểm & ngưỡng hạng thẻ Loyalty.');
    } catch (err) {
      setLoyaltyError(errorText(err));
    } finally {
      setLoyaltySaving(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <AppLayout
      title="Khuyến mãi & Cấu hình Loyalty"
      subtitle="Quản lý chương trình khuyến mãi, voucher đổi điểm và cấu hình quy đổi điểm / nâng hạng thành viên."
    >
      <div className="admin-tabs">
        <button
          type="button"
          className={`admin-tab ${activeTab === 'promotions' ? 'active' : ''}`}
          onClick={() => setActiveTab('promotions')}
        >
          Chương trình khuyến mãi ({total})
        </button>
        <button
          type="button"
          className={`admin-tab ${activeTab === 'loyalty' ? 'active' : ''}`}
          onClick={() => setActiveTab('loyalty')}
        >
          Cấu hình điểm &amp; Hạng thẻ Loyalty
        </button>
      </div>

      {activeTab === 'loyalty' ? (
        <>
          {loyaltyNotice && <div className="admin-banner success">{loyaltyNotice}</div>}
          {loyaltyError && <div className="admin-banner error">{loyaltyError}</div>}

          <div className="report-cards">
            <div className="report-card">
              <div className="label">Tỷ lệ quy đổi hiện tại</div>
              <div className="value">
                {formatMoney(loyaltyConfig?.pointsPerAmount)} đ = 1 điểm
              </div>
              <div className="sub">Áp dụng tự động khi hoàn tất đơn POS</div>
            </div>
            <div className="report-card accent-cyan">
              <div className="label">Hạng SILVER</div>
              <div className="value">
                ≥ {formatMoney(loyaltyConfig?.silverThreshold)} điểm
              </div>
              <div className="sub">Điểm tích lũy trọn đời</div>
            </div>
            <div className="report-card accent-amber">
              <div className="label">Hạng GOLD</div>
              <div className="value">≥ {formatMoney(loyaltyConfig?.goldThreshold)} điểm</div>
              <div className="sub">Điểm tích lũy trọn đời</div>
            </div>
            <div className="report-card accent-green">
              <div className="label">Hạng PLATINUM</div>
              <div className="value">
                ≥ {formatMoney(loyaltyConfig?.platinumThreshold)} điểm
              </div>
              <div className="sub">
                {loyaltyConfig?.updatedAt
                  ? `Cập nhật: ${formatDateTime(loyaltyConfig.updatedAt)}`
                  : 'Hạng cao nhất'}
              </div>
            </div>
          </div>

          <div className="admin-card">
            <h2>Chỉnh sửa cấu hình tích điểm &amp; Hạng thẻ (FR-LY-04)</h2>
            {loyaltyLoading ? (
              <div className="admin-empty">Đang tải cấu hình Loyalty...</div>
            ) : (
              <form className="admin-form promo-form-grid" onSubmit={handleSaveLoyaltyConfig}>
                <div className="admin-field">
                  <label htmlFor="loyalty-rate">Số tiền để tích 1 điểm (VNĐ)</label>
                  <input
                    id="loyalty-rate"
                    type="number"
                    min={1000}
                    step={1000}
                    value={loyaltyForm.pointsPerAmount}
                    onChange={(e) =>
                      setLoyaltyForm({ ...loyaltyForm, pointsPerAmount: e.target.value })
                    }
                    disabled={loyaltySaving}
                  />
                </div>
                <div className="admin-field">
                  <label htmlFor="loyalty-silver">Ngưỡng hạng SILVER (điểm)</label>
                  <input
                    id="loyalty-silver"
                    type="number"
                    min={0}
                    step={10}
                    value={loyaltyForm.silverThreshold}
                    onChange={(e) =>
                      setLoyaltyForm({ ...loyaltyForm, silverThreshold: e.target.value })
                    }
                    disabled={loyaltySaving}
                  />
                </div>
                <div className="admin-field">
                  <label htmlFor="loyalty-gold">Ngưỡng hạng GOLD (điểm)</label>
                  <input
                    id="loyalty-gold"
                    type="number"
                    min={1}
                    step={10}
                    value={loyaltyForm.goldThreshold}
                    onChange={(e) =>
                      setLoyaltyForm({ ...loyaltyForm, goldThreshold: e.target.value })
                    }
                    disabled={loyaltySaving}
                  />
                </div>
                <div className="admin-field">
                  <label htmlFor="loyalty-platinum">Ngưỡng hạng PLATINUM (điểm)</label>
                  <input
                    id="loyalty-platinum"
                    type="number"
                    min={2}
                    step={50}
                    value={loyaltyForm.platinumThreshold}
                    onChange={(e) =>
                      setLoyaltyForm({ ...loyaltyForm, platinumThreshold: e.target.value })
                    }
                    disabled={loyaltySaving}
                  />
                </div>

                <div className="admin-actions promo-form-actions">
                  <button
                    type="submit"
                    className="admin-btn primary"
                    disabled={loyaltySaving}
                  >
                    {loyaltySaving ? 'Đang lưu...' : 'Lưu cấu hình Loyalty'}
                  </button>
                  <button
                    type="button"
                    className="admin-btn"
                    onClick={() => void loadLoyaltyConfig()}
                    disabled={loyaltySaving || loyaltyLoading}
                  >
                    Tải lại
                  </button>
                </div>
              </form>
            )}
          </div>
        </>
      ) : (
        <>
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
                        <td>
                          <strong>{promotion.code}</strong>
                        </td>
                        <td>
                          {promotion.name}
                          {promotion.description && (
                            <div className="admin-muted">{promotion.description}</div>
                          )}
                        </td>
                        <td>
                          {formatDiscount(promotion)}
                          {promotion.maxDiscountAmount !== null && (
                            <div className="admin-muted">
                              Tối đa {formatMoney(promotion.maxDiscountAmount)} đ
                            </div>
                          )}
                        </td>
                        <td>{formatMoney(promotion.minOrderAmount)} đ</td>
                        <td>{promotion.pointsCost}</td>
                        <td>
                          {formatDateTime(promotion.startDate)}
                          <br />→ {formatDateTime(promotion.endDate)}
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
                              onClick={() => void handleDeactivate(promotion)}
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
                  onClick={() => void load(page - 1, statusFilter)}
                  disabled={loading || page <= 1}
                >
                  ← Trang trước
                </button>
                <button
                  className="admin-btn small"
                  type="button"
                  onClick={() => void load(page + 1, statusFilter)}
                  disabled={loading || page >= totalPages}
                >
                  Trang sau →
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </AppLayout>
  );
};
