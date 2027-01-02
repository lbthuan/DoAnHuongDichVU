import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppLayout } from '../../components/AppLayout';
import { ApiClientError } from '../../services/apiClient';
import {
  createStore,
  deleteStore,
  listStores,
  updateStore,
  type Store,
  type StoreInput,
} from './storesApi';
import './admin.css';
import '../inventory/inventory.css';

const PAGE_SIZE = 10;

interface StoreFormState {
  name: string;
  address: string;
  phone: string;
  lat: string;
  lng: string;
  isMainBranch: boolean;
}

const EMPTY_FORM: StoreFormState = {
  name: '',
  address: '',
  phone: '',
  lat: '',
  lng: '',
  isMainBranch: false,
};

const errorText = (err: unknown): string => {
  if (err instanceof ApiClientError) {
    const fieldMessage = err.fields ? Object.values(err.fields)[0] : null;
    return fieldMessage || err.message;
  }
  return err instanceof Error ? err.message : 'Có lỗi xảy ra.';
};

export const StoresPage: React.FC = () => {
  const [stores, setStores] = useState<Store[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<StoreFormState>(EMPTY_FORM);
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
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [keyword]);

  const filteredStores = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    if (!kw) return stores;
    return stores.filter(
      (s) =>
        s.name.toLowerCase().includes(kw) ||
        s.address.toLowerCase().includes(kw) ||
        s.id.toLowerCase().includes(kw) ||
        (s.phone ?? '').toLowerCase().includes(kw)
    );
  }, [stores, keyword]);

  const totalPages = Math.max(1, Math.ceil(filteredStores.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedStores = useMemo(
    () => filteredStores.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredStores, safePage]
  );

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
      phone: store.phone ?? '',
      lat: store.lat === null || store.lat === undefined ? '' : String(store.lat),
      lng: store.lng === null || store.lng === undefined ? '' : String(store.lng),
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
    const phone = form.phone.trim();
    if (!name) return setFormError('Tên chi nhánh không được để trống.');
    if (!address) return setFormError('Địa chỉ không được để trống.');

    let lat: number | null = null;
    let lng: number | null = null;
    if (form.lat.trim() !== '') {
      lat = Number(form.lat);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
        return setFormError('Vĩ độ (lat) phải nằm trong khoảng -90 đến 90.');
      }
    }
    if (form.lng.trim() !== '') {
      lng = Number(form.lng);
      if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
        return setFormError('Kinh độ (lng) phải nằm trong khoảng -180 đến 180.');
      }
    }

    setSaving(true);
    try {
      const payload: StoreInput = {
        name,
        address,
        phone: phone || null,
        lat,
        lng,
        isMainBranch: form.isMainBranch,
      };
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
    <AppLayout
      title="Quản lý Chi nhánh"
      subtitle="Thêm, sửa, xoá chi nhánh cùng thông tin liên hệ và tọa độ cửa hàng."
    >
      {notice && <div className="admin-banner success">{notice}</div>}
      {loadError && <div className="admin-banner error">{loadError}</div>}

      <div className="admin-card">
        <h2>{editingId ? 'Sửa chi nhánh' : 'Thêm chi nhánh mới'}</h2>
        {formError && <div className="admin-banner error">{formError}</div>}

        <form className="admin-form inventory-form-grid" onSubmit={handleSubmit}>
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
            <label htmlFor="store-phone">Số điện thoại</label>
            <input
              id="store-phone"
              type="text"
              value={form.phone}
              maxLength={20}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              placeholder="VD: 028 3822 1234"
              disabled={saving}
            />
          </div>
          <div className="admin-field" style={{ gridColumn: '1 / -1' }}>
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
          <div className="admin-field">
            <label htmlFor="store-lat">Vĩ độ (lat)</label>
            <input
              id="store-lat"
              type="number"
              step="any"
              value={form.lat}
              onChange={(e) => setForm({ ...form, lat: e.target.value })}
              placeholder="VD: 10.7769"
              disabled={saving}
            />
          </div>
          <div className="admin-field">
            <label htmlFor="store-lng">Kinh độ (lng)</label>
            <input
              id="store-lng"
              type="number"
              step="any"
              value={form.lng}
              onChange={(e) => setForm({ ...form, lng: e.target.value })}
              placeholder="VD: 106.7009"
              disabled={saving}
            />
          </div>
          <label className="admin-checkbox" style={{ alignSelf: 'end', paddingBottom: 8 }}>
            <input
              type="checkbox"
              checked={form.isMainBranch}
              onChange={(e) => setForm({ ...form, isMainBranch: e.target.checked })}
              disabled={saving}
            />
            Là chi nhánh chính
          </label>

          <div className="admin-actions inventory-form-actions">
            <button className="admin-btn primary" type="submit" disabled={saving}>
              {saving ? 'Đang lưu...' : editingId ? 'Lưu thay đổi' : 'Thêm chi nhánh'}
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
        <div className="admin-card-head">
          <h2>Danh sách chi nhánh ({filteredStores.length})</h2>
          <input
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="Tìm tên, địa chỉ, SĐT..."
            style={{
              padding: '7px 11px',
              borderRadius: 8,
              border: '1px solid var(--border-strong)',
              minWidth: 220,
            }}
          />
        </div>

        {loading ? (
          <div className="admin-empty">Đang tải danh sách...</div>
        ) : pagedStores.length === 0 ? (
          <div className="admin-empty">Chưa có chi nhánh nào phù hợp.</div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Mã</th>
                  <th>Tên chi nhánh</th>
                  <th>Địa chỉ</th>
                  <th>Số điện thoại</th>
                  <th>Tọa độ (Lat, Lng)</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {pagedStores.map((store) => (
                  <tr key={store.id}>
                    <td>
                      <strong>{store.id}</strong>
                    </td>
                    <td>
                      <strong>{store.name}</strong>{' '}
                      {store.isMainBranch && (
                        <span className="admin-badge info" style={{ marginLeft: 4 }}>
                          Chi nhánh chính
                        </span>
                      )}
                    </td>
                    <td>{store.address}</td>
                    <td>{store.phone ?? '—'}</td>
                    <td>
                      {store.lat != null && store.lng != null
                        ? `${store.lat}, ${store.lng}`
                        : '—'}
                    </td>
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
                          onClick={() => void handleDelete(store)}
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

        <div className="inventory-pager">
          <span>
            Tổng {filteredStores.length} chi nhánh · Trang {safePage}/{totalPages}
          </span>
          <div className="admin-actions">
            <button
              type="button"
              className="admin-btn small"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              ← Trang trước
            </button>
            <button
              type="button"
              className="admin-btn small"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Trang sau →
            </button>
          </div>
        </div>
      </div>
    </AppLayout>
  );
};
