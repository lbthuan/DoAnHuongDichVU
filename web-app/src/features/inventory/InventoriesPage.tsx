import React, { useCallback, useEffect, useState } from 'react';
import { AppLayout } from '../../components/AppLayout';
import { useAuth } from '../../context/AuthContext';
import { ApiClientError } from '../../services/apiClient';
import { listStores, type Store } from '../admin/storesApi';
import type { StoreInventoryItem } from '../pos/types';
import { listBranchInventories } from './inventoriesApi';
import '../admin/admin.css';
import '../admin/reports.css';
import './inventory.css';

const PAGE_SIZE = 20;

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

export const InventoriesPage: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  const [stores, setStores] = useState<Store[]>([]);
  const [storeId, setStoreId] = useState<string>('');
  const [keyword, setKeyword] = useState<string>('');
  const [lowStockOnly, setLowStockOnly] = useState<boolean>(false);

  const [items, setItems] = useState<StoreInventoryItem[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    listStores()
      .then((list) => setStores(list))
      .catch(() => setStores([]));
  }, [isAdmin]);

  const load = useCallback(
    async (targetPage: number) => {
      setLoading(true);
      setError(null);
      try {
        const res = await listBranchInventories({
          storeId: isAdmin ? storeId || undefined : user?.storeId || undefined,
          keyword,
          lowStockOnly,
          page: targetPage,
          size: PAGE_SIZE,
        });
        setItems(res.items);
        setPage(res.page);
        setTotal(res.total);
      } catch (err) {
        setError(errorText(err));
      } finally {
        setLoading(false);
      }
    },
    [isAdmin, storeId, user?.storeId, keyword, lowStockOnly]
  );

  useEffect(() => {
    void load(1);
  }, [load]);

  const storeNameOf = (id: string): string =>
    stores.find((s) => s.id === id)?.name ??
    (user?.storeId === id && user?.storeName ? user.storeName : id);

  const lowCount = items.filter((i) => i.isLowStock).length;
  const outCount = items.filter((i) => i.quantity <= 0).length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <AppLayout
      title="Tồn kho tổng hợp chi nhánh"
      subtitle="Theo dõi số lượng tồn kho thực tế, tìm kiếm theo tên/SKU/barcode và lọc nhanh hàng sắp hết."
    >
      {error && <div className="admin-banner error">{error}</div>}

      <div className="report-cards">
        <div className="report-card">
          <div className="label">Tổng dòng tồn kho khớp lọc</div>
          <div className="value">{total.toLocaleString('vi-VN')}</div>
          <div className="sub">
            {isAdmin ? (storeId ? storeNameOf(storeId) : 'Toàn hệ thống') : user?.storeName || user?.storeId}
          </div>
        </div>
        <div className="report-card accent-amber">
          <div className="label">Sắp hết (trang hiện tại)</div>
          <div className="value">{lowCount}</div>
          <div className="sub">Tồn kho ≤ ngưỡng tối thiểu</div>
        </div>
        <div className="report-card accent-cyan">
          <div className="label">Hết hàng (trang hiện tại)</div>
          <div className="value">{outCount}</div>
          <div className="sub">Số lượng tồn = 0</div>
        </div>
      </div>

      <div className="admin-card">
        <div className="admin-card-head">
          <h2>Danh sách tồn kho ({total})</h2>
          <button
            type="button"
            className="admin-btn small"
            onClick={() => void load(page)}
            disabled={loading}
          >
            Làm mới
          </button>
        </div>

        <form
          className="inventory-filters"
          onSubmit={(e) => {
            e.preventDefault();
            void load(1);
          }}
        >
          <input
            type="text"
            className="inventory-search"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="Tìm theo tên sản phẩm, SKU hoặc mã vạch..."
            aria-label="Tìm kiếm tồn kho"
          />

          {isAdmin && (
            <select
              value={storeId}
              onChange={(e) => setStoreId(e.target.value)}
              aria-label="Chọn chi nhánh"
            >
              <option value="">Tất cả chi nhánh</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}

          <label className="admin-checkbox" style={{ padding: '0 6px' }}>
            <input
              type="checkbox"
              checked={lowStockOnly}
              onChange={(e) => setLowStockOnly(e.target.checked)}
            />
            Chỉ xem hàng sắp hết
          </label>

          <button type="submit" className="admin-btn primary" disabled={loading}>
            Tìm kiếm
          </button>
        </form>

        {loading ? (
          <div className="admin-empty">Đang tải dữ liệu tồn kho...</div>
        ) : items.length === 0 ? (
          <div className="admin-empty">Không có dòng tồn kho nào phù hợp.</div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  {isAdmin && <th>Chi nhánh</th>}
                  <th>SKU</th>
                  <th>Sản phẩm</th>
                  <th>Danh mục</th>
                  <th>Mã vạch</th>
                  <th>Giá bán</th>
                  <th>Tồn hiện tại</th>
                  <th>Tối thiểu</th>
                  <th>Cảnh báo</th>
                  <th>Cập nhật</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.inventoryId}>
                    {isAdmin && <td>{storeNameOf(item.storeId)}</td>}
                    <td>
                      <strong>{item.sku}</strong>
                    </td>
                    <td>
                      {item.name}
                      {item.productStatus !== 'ACTIVE' && (
                        <span className="admin-badge inactive" style={{ marginLeft: 6 }}>
                          Ngừng bán
                        </span>
                      )}
                    </td>
                    <td>{item.category}</td>
                    <td>{item.barcode ?? '—'}</td>
                    <td>{formatMoney(item.sellingPrice)}</td>
                    <td>
                      <strong>
                        {item.quantity} {item.unit}
                      </strong>
                    </td>
                    <td>{item.minQuantity}</td>
                    <td>
                      {item.quantity <= 0 ? (
                        <span className="admin-badge danger">Hết hàng</span>
                      ) : item.isLowStock ? (
                        <span className="admin-badge warning">Sắp hết</span>
                      ) : (
                        <span className="admin-badge">Ổn định</span>
                      )}
                    </td>
                    <td>{formatDateTime(item.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="inventory-pager">
          <span>
            Tổng {total} dòng · Trang {page}/{totalPages}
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
    </AppLayout>
  );
};
