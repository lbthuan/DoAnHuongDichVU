import React, { useCallback, useEffect, useState } from 'react';
import { AppLayout } from '../../components/AppLayout';
import { useAuth } from '../../context/AuthContext';
import { ApiClientError } from '../../services/apiClient';
import { listStores, type Store } from '../admin/storesApi';
import { listInventoryAlerts, type InventoryAlert } from './alertsApi';
import '../admin/admin.css';
import './inventory.css';

const PAGE_SIZE = 20;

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

export const AlertsPage: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  const [stores, setStores] = useState<Store[]>([]);
  const [storeId, setStoreId] = useState('');
  const [page, setPage] = useState(1);

  const [alerts, setAlerts] = useState<InventoryAlert[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (selectedStore: string, nextPage: number) => {
    setLoading(true);
    setError(null);
    try {
      const result = await listInventoryAlerts({
        storeId: selectedStore || undefined,
        page: nextPage,
        size: PAGE_SIZE,
      });
      setAlerts(result.items);
      setTotal(result.total);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    listStores()
      .then((items) => setStores(items))
      .catch(() => setStores([]));
  }, [isAdmin]);

  useEffect(() => {
    void load(storeId, page);
  }, [load, storeId, page]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <AppLayout
      title="Cảnh báo tồn thấp"
      subtitle="Các mặt hàng đang có số lượng tồn kho bằng hoặc thấp hơn ngưỡng tối thiểu."
    >
      {error && <div className="admin-banner error">{error}</div>}

      <div className="admin-card">
        <div className="admin-card-head">
          <h2>Danh sách cảnh báo ({total})</h2>
          <button
            type="button"
            className="admin-btn small"
            onClick={() => void load(storeId, page)}
            disabled={loading}
          >
            Làm mới
          </button>
        </div>

        <div className="inventory-filters">
          {isAdmin ? (
            <select
              value={storeId}
              onChange={(e) => {
                setStoreId(e.target.value);
                setPage(1);
              }}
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
            <span className="admin-muted">
              Chi nhánh: <strong>{user?.storeName ?? user?.storeId ?? '—'}</strong>
            </span>
          )}
        </div>

        {loading ? (
          <div className="admin-empty">Đang tải danh sách...</div>
        ) : alerts.length === 0 ? (
          <div className="admin-empty">Không có mặt hàng nào dưới mức tối thiểu.</div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  {isAdmin && <th>Chi nhánh</th>}
                  <th>SKU</th>
                  <th>Sản phẩm</th>
                  <th>Danh mục</th>
                  <th>Tồn hiện tại</th>
                  <th>Mức tối thiểu</th>
                  <th>Còn thiếu</th>
                  <th>Cập nhật</th>
                </tr>
              </thead>
              <tbody>
                {alerts.map((alert) => (
                  <tr key={alert.inventoryId}>
                    {isAdmin && <td>{alert.storeName ?? alert.storeId}</td>}
                    <td>
                      <strong>{alert.sku}</strong>
                    </td>
                    <td>{alert.name}</td>
                    <td>{alert.category}</td>
                    <td>
                      <strong style={{ color: alert.quantity <= 0 ? 'var(--danger)' : 'var(--warning)' }}>
                        {alert.quantity} {alert.unit}
                      </strong>
                    </td>
                    <td>{alert.minQuantity}</td>
                    <td>
                      <span className={alert.quantity <= 0 ? 'admin-badge danger' : 'admin-badge warning'}>
                        Thiếu {alert.shortageQuantity} {alert.unit}
                      </span>
                    </td>
                    <td>{formatDateTime(alert.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && totalPages > 1 && (
          <div className="inventory-pager">
            <span>
              Trang {page}/{totalPages}
            </span>
            <div className="admin-actions">
              <button
                className="admin-btn small"
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
              >
                ← Trang trước
              </button>
              <button
                className="admin-btn small"
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
              >
                Trang sau →
              </button>
            </div>
          </div>
        )}
      </div>
    </AppLayout>
  );
};
