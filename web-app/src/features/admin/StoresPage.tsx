import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError } from '../../services/apiClient';
import { useAuth } from '../../context/AuthContext';
import {
  createStore,
  deleteStore,
  listStores,
  updateStore,
  type Store,
  type StoreInput,
} from './storesApi';
import './admin.css';

const EMPTY_FORM: StoreInput = { name: '', address: '', isMainBranch: false };

const errorText = (err: unknown): string => {
  if (err instanceof ApiClientError) {
    const fieldMessage = err.fields ? Object.values(err.fields)[0] : null;
    return fieldMessage || err.message;
  }
  return err instanceof Error ? err.message : 'Có lỗi xảy ra.';
};

export const StoresPage: React.FC = () => {
  const { logout } = useAuth();
  const [stores, setStores] = useState<Store[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<StoreInput>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await listStores();
      setStores(data);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const resetForm = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
  };

  const startEdit = (store: Store) => {
    setEditingId(store.id);
    setForm({
      name: store.name,
      address: store.address,
      isMainBranch: store.isMainBranch,
    });
    setFormError(null);
    setNotice(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setNotice(null);

    const name = form.name.trim();
    const address = form.address.trim();
    if (!name) {
      setFormError('Tên chi nhánh không được để trống.');
      return;
    }
    if (!address) {
      setFormError('Địa chỉ không được để trống.');
      return;
    }

    setSaving(true);
    try {
      const payload: StoreInput = { name, address, isMainBranch: form.isMainBranch };
      if (editingId) {
        await updateStore(editingId, payload);
        setNotice('Đã cập nhật chi nhánh.');
      } else {
        await createStore(payload);
        setNotice('Đã thêm chi nhánh mới.');
      }
      resetForm();
      await load();
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (store: Store) => {
    setNotice(null);
    setFormError(null);
    const ok = window.confirm(`Bạn có chắc muốn xoá chi nhánh "${store.name}" không?`);
    if (!ok) return;

    setDeletingId(store.id);
    try {
      await deleteStore(store.id);
      setNotice(`Đã xoá chi nhánh "${store.name}".`);
      if (editingId === store.id) resetForm();
      await load();
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="admin-shell">
      <div className="admin-container">
        <div className="admin-topbar">
          <div>
            <h1>Quản lý chi nhánh</h1>
            <p>Thêm, sửa, xoá chi nhánh của cửa hàng.</p>
          </div>
          <nav className="admin-nav">
            <Link className="admin-link" to="/catalog-inventory/products">
              Sản phẩm
            </Link>
            <Link className="admin-link" to="/catalog-inventory/categories">
              Danh mục
            </Link>
            <Link className="admin-link" to="/admin/promotions">
              Khuyến mãi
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
          <h2>{editingId ? 'Sửa chi nhánh' : 'Thêm chi nhánh'}</h2>
          {formError && <div className="admin-banner error">{formError}</div>}

          <form className="admin-form" onSubmit={handleSubmit}>
            <div className="admin-field">
              <label htmlFor="store-name">Tên chi nhánh</label>
              <input
                id="store-name"
                type="text"
                value={form.name}
                maxLength={100}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="VD: Chi nhánh Tân Bình"
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="store-address">Địa chỉ</label>
              <input
                id="store-address"
                type="text"
                value={form.address}
                maxLength={200}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder="Số nhà, đường, phường, quận..."
                disabled={saving}
              />
            </div>
            <label className="admin-checkbox">
              <input
                type="checkbox"
                checked={form.isMainBranch}
                onChange={(e) => setForm({ ...form, isMainBranch: e.target.checked })}
                disabled={saving}
              />
              Là chi nhánh chính
            </label>

            <div className="admin-actions">
              <button className="admin-btn primary" type="submit" disabled={saving}>
                {saving ? 'Đang lưu...' : editingId ? 'Lưu thay đổi' : 'Thêm chi nhánh'}
              </button>
              {editingId && (
                <button
                  className="admin-btn"
                  type="button"
                  onClick={resetForm}
                  disabled={saving}
                >
                  Hủy sửa
                </button>
              )}
            </div>
          </form>
        </div>

        <div className="admin-card">
          <h2>Danh sách chi nhánh</h2>
          {loading ? (
            <div className="admin-empty">Đang tải danh sách...</div>
          ) : stores.length === 0 ? (
            <div className="admin-empty">Chưa có chi nhánh nào.</div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Mã</th>
                    <th>Tên chi nhánh</th>
                    <th>Địa chỉ</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {stores.map((store) => (
                    <tr key={store.id}>
                      <td>{store.id}</td>
                      <td>
                        {store.name}{' '}
                        {store.isMainBranch && <span className="admin-badge">Chi nhánh chính</span>}
                      </td>
                      <td>{store.address}</td>
                      <td>
                        <div className="admin-actions">
                          <button
                            className="admin-btn small"
                            type="button"
                            onClick={() => startEdit(store)}
                            disabled={saving || deletingId === store.id}
                          >
                            Sửa
                          </button>
                          <button
                            className="admin-btn small danger"
                            type="button"
                            onClick={() => handleDelete(store)}
                            disabled={deletingId === store.id}
                          >
                            {deletingId === store.id ? 'Đang xoá...' : 'Xoá'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
