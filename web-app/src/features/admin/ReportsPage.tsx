import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { ApiClientError } from '../../services/apiClient';
import { listStores, type Store } from './storesApi';
import {
  getDashboardReport,
  getRevenueReport,
  getStoresComparisonReport,
  getTopProductsReport,
  type DashboardReport,
  type ReportPeriod,
  type ReportQuery,
  type RevenueReport,
  type StoresComparisonReport,
  type TopProductsReport,
} from './reportsApi';
import './admin.css';
import './reports.css';

type FilterMode = ReportPeriod | 'CUSTOM';

const errorText = (err: unknown): string => {
  if (err instanceof ApiClientError) {
    const fieldMessage = err.fields ? Object.values(err.fields)[0] : null;
    return fieldMessage || err.message;
  }
  return err instanceof Error ? err.message : 'Có lỗi xảy ra.';
};

const formatMoney = (value: number | null | undefined): string =>
  value === null || value === undefined ? '—' : `${Number(value).toLocaleString('vi-VN')} đ`;

const formatCompact = (value: number): string => {
  if (Math.abs(value) >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)} tỷ`;
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)} tr`;
  if (Math.abs(value) >= 1_000) return `${Math.round(value / 1_000)} k`;
  return String(value);
};

const formatDateVN = (dateKey: string): string => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split('-');
  return `${d}/${m}/${y}`;
};

const todayKey = (): string => {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

const PERIOD_LABELS: Record<FilterMode, string> = {
  DAY: 'Hôm nay',
  WEEK: 'Tuần này',
  MONTH: 'Tháng này',
  YEAR: 'Năm nay',
  CUSTOM: 'Khoảng ngày tuỳ chọn',
};

const ReportChart: React.FC<{ report: RevenueReport }> = ({ report }) => {
  const max = Math.max(...report.points.map((p) => p.revenue), 0);

  if (report.points.length === 0) {
    return <div className="admin-empty">Không có dữ liệu doanh thu trong khoảng này.</div>;
  }

  return (
    <>
      <div className="report-chart">
        {report.points.map((point) => {
          const percent = max > 0 ? Math.round((point.revenue / max) * 100) : 0;
          return (
            <div className="report-bar-col" key={point.key} title={`${point.label}: ${formatMoney(point.revenue)}`}>
              {max > 0 && <span className="report-bar-value">{formatCompact(point.revenue)}</span>}
              <div
                className="report-bar"
                style={{
                  height: point.revenue > 0 ? `${Math.max(percent, 2)}%` : '2px',
                  opacity: point.revenue > 0 ? 1 : 0.35,
                }}
              />
            </div>
          );
        })}
      </div>
      <div className="report-bar-labels">
        {report.points.map((point) => (
          <div className="report-bar-label" key={point.key}>
            {point.label}
          </div>
        ))}
      </div>
    </>
  );
};

export const ReportsPage: React.FC = () => {
  const { user, logout } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  const [stores, setStores] = useState<Store[]>([]);
  const [mode, setMode] = useState<FilterMode>('MONTH');
  const [from, setFrom] = useState<string>(todayKey);
  const [to, setTo] = useState<string>(todayKey);
  const [storeId, setStoreId] = useState<string>('');

  const [dashboard, setDashboard] = useState<DashboardReport | null>(null);
  const [revenue, setRevenue] = useState<RevenueReport | null>(null);
  const [topProducts, setTopProducts] = useState<TopProductsReport | null>(null);
  const [comparison, setComparison] = useState<StoresComparisonReport | null>(null);
  const [stale, setStale] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    listStores()
      .then((items) => {
        if (!cancelled) setStores(items);
      })
      .catch(() => {
        // Không tải được danh sách chi nhánh: vẫn xem báo cáo toàn hệ thống.
      });
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const buildQuery = useCallback((): ReportQuery | null => {
    if (mode === 'CUSTOM') {
      if (!from || !to) return null;
      return { from, to, storeId: isAdmin && storeId ? storeId : undefined };
    }
    return { period: mode, storeId: isAdmin && storeId ? storeId : undefined };
  }, [mode, from, to, storeId, isAdmin]);

  const load = useCallback(async () => {
    const query = buildQuery();
    if (!query) {
      setError('Hãy chọn đủ ngày bắt đầu và ngày kết thúc.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [dashboardRes, revenueRes, topRes] = await Promise.all([
        getDashboardReport(query),
        getRevenueReport(query),
        getTopProductsReport(query),
      ]);
      let comparisonRes: { data: StoresComparisonReport; stale: boolean } | null = null;
      if (isAdmin) {
        try {
          comparisonRes = await getStoresComparisonReport(query);
        } catch {
          comparisonRes = null;
        }
      }
      setDashboard(dashboardRes.data);
      setRevenue(revenueRes.data);
      setTopProducts(topRes.data);
      setComparison(comparisonRes ? comparisonRes.data : null);
      setStale(
        dashboardRes.stale || revenueRes.stale || topRes.stale || !!comparisonRes?.stale
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [buildQuery, isAdmin]);

  useEffect(() => {
    load();
    // Chỉ tải lại khi bộ lọc đổi.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, from, to, storeId, isAdmin]);

  return (
    <div className="admin-shell">
      <div className="admin-container">
        <div className="admin-topbar">
          <div>
            <h1>Báo cáo &amp; dashboard</h1>
            <p>Doanh thu, đơn hàng, sản phẩm bán chạy và so sánh chi nhánh.</p>
          </div>
          <nav className="admin-nav">
            <Link className="admin-link" to="/admin/stores">
              Chi nhánh
            </Link>
            <Link className="admin-link" to="/catalog-inventory/products">
              Sản phẩm
            </Link>
            <Link className="admin-link" to="/admin/promotions">
              Khuyến mãi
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

        <div className="admin-card">
          <div className="report-filters">
            <div className="admin-field">
              <label htmlFor="report-mode">Kỳ báo cáo</label>
              <select
                id="report-mode"
                value={mode}
                onChange={(e) => setMode(e.target.value as FilterMode)}
              >
                <option value="DAY">{PERIOD_LABELS.DAY}</option>
                <option value="WEEK">{PERIOD_LABELS.WEEK}</option>
                <option value="MONTH">{PERIOD_LABELS.MONTH}</option>
                <option value="YEAR">{PERIOD_LABELS.YEAR}</option>
                <option value="CUSTOM">{PERIOD_LABELS.CUSTOM}</option>
              </select>
            </div>

            {mode === 'CUSTOM' && (
              <>
                <div className="admin-field">
                  <label htmlFor="report-from">Từ ngày</label>
                  <input
                    id="report-from"
                    type="date"
                    value={from}
                    max={to || undefined}
                    onChange={(e) => setFrom(e.target.value)}
                  />
                </div>
                <div className="admin-field">
                  <label htmlFor="report-to">Đến ngày</label>
                  <input
                    id="report-to"
                    type="date"
                    value={to}
                    min={from || undefined}
                    onChange={(e) => setTo(e.target.value)}
                  />
                </div>
              </>
            )}

            {isAdmin && (
              <div className="admin-field">
                <label htmlFor="report-store">Chi nhánh</label>
                <select
                  id="report-store"
                  value={storeId}
                  onChange={(e) => setStoreId(e.target.value)}
                >
                  <option value="">Tất cả chi nhánh</option>
                  {stores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button className="admin-btn primary" type="button" onClick={load} disabled={loading}>
              {loading ? 'Đang tải...' : 'Xem báo cáo'}
            </button>
          </div>
        </div>

        {stale && (
          <div className="admin-banner warning">
            Dữ liệu có thể chưa được cập nhật mới nhất.
          </div>
        )}
        {error && <div className="admin-banner error">{error}</div>}
        {!isAdmin && (
          <div className="report-range-note">
            Bạn đang xem báo cáo của chi nhánh được phân công.
          </div>
        )}

        {dashboard && (
          <div className="report-cards">
            <div className="report-card">
              <div className="label">Doanh thu ({dashboard.range.from === dashboard.range.to ? formatDateVN(dashboard.range.from) : `${formatDateVN(dashboard.range.from)} – ${formatDateVN(dashboard.range.to)}`})</div>
              <div className="value">{formatMoney(dashboard.revenue)}</div>
              <div className="sub">
                Kỳ trước: {formatMoney(dashboard.previousRevenue)} ·{' '}
                <span
                  className={`delta ${
                    dashboard.revenueChangePercent > 0
                      ? 'up'
                      : dashboard.revenueChangePercent < 0
                        ? 'down'
                        : ''
                  }`}
                >
                  {dashboard.revenueChangePercent > 0 ? '+' : ''}
                  {dashboard.revenueChangePercent}%
                </span>
              </div>
            </div>

            <div className="report-card">
              <div className="label">Số đơn hàng</div>
              <div className="value">{dashboard.orderCount.toLocaleString('vi-VN')}</div>
              <div className="sub">Kỳ trước: {dashboard.previousOrderCount.toLocaleString('vi-VN')}</div>
            </div>

            <div className="report-card">
              <div className="label">Giá trị đơn trung bình</div>
              <div className="value">{formatMoney(dashboard.averageOrderValue)}</div>
              <div className="sub">Trong kỳ báo cáo</div>
            </div>

            <div className="report-card">
              <div className="label">Mặt hàng tồn thấp</div>
              <div className="value">{dashboard.lowStockItemCount.toLocaleString('vi-VN')}</div>
              <div className="sub">Số lượng tồn ≤ ngưỡng cảnh báo</div>
            </div>
          </div>
        )}

        <div className="admin-card">
          <h2>Biểu đồ doanh thu</h2>
          {revenue ? (
            <>
              <div className="report-range-note">
                Tổng doanh thu: {formatMoney(revenue.totalRevenue)} ·{' '}
                {formatDateVN(revenue.range.from)} – {formatDateVN(revenue.range.to)}
              </div>
              <ReportChart report={revenue} />
            </>
          ) : (
            <div className="admin-empty">{loading ? 'Đang tải biểu đồ...' : 'Chưa có dữ liệu.'}</div>
          )}
        </div>

        <div className="admin-card">
          <h2>Top 5 sản phẩm bán chạy</h2>
          {topProducts && topProducts.items.length > 0 ? (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Sản phẩm</th>
                    <th>SKU</th>
                    <th>Số lượng bán</th>
                    <th>Doanh thu</th>
                  </tr>
                </thead>
                <tbody>
                  {topProducts.items.map((item, index) => (
                    <tr key={item.sku ?? `${item.name}-${index}`}>
                      <td>{index + 1}</td>
                      <td>{item.name}</td>
                      <td>{item.sku ?? '—'}</td>
                      <td>{item.soldQuantity.toLocaleString('vi-VN')}</td>
                      <td>{formatMoney(item.totalRevenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="admin-empty">
              {loading ? 'Đang tải danh sách...' : 'Không có sản phẩm nào được bán trong kỳ này.'}
            </div>
          )}
        </div>

        {isAdmin && (
          <div className="admin-card">
            <h2>So sánh chi nhánh</h2>
            {comparison && comparison.stores.length > 0 ? (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Chi nhánh</th>
                      <th>Doanh thu</th>
                      <th>Tỷ trọng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.stores.map((store) => (
                      <tr key={store.storeId}>
                        <td>
                          {store.name}
                          {store.isMainBranch ? ' (chi nhánh chính)' : ''}
                        </td>
                        <td>{formatMoney(store.revenue)}</td>
                        <td>
                          <div className="report-share">
                            <div className="report-share-track">
                              <div
                                className="report-share-fill"
                                style={{ width: `${Math.min(Math.max(store.sharePercent, 0), 100)}%` }}
                              />
                            </div>
                            <span>{store.sharePercent}%</span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="admin-empty">
                {loading ? 'Đang tải số liệu...' : 'Chưa có số liệu so sánh chi nhánh.'}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
