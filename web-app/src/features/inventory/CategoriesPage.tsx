import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError } from '../../services/apiClient';
import { useAuth } from '../../context/AuthContext';
import {
  createCategory,
  deleteCategory,
  listCategories,
  updateCategory,
  type Category,
} from './catalogApi';
import '../admin/admin.css';
import './inventory.css';

const errorText = (err: unknown): string => {
  if (err instanceof ApiClientError) {
    const fieldMessage = err.fields ? Object.values(err.fields)[0] : null;
    return fieldMessage || err.message;
  }
  return err instanceof Error ? err.message : 'Có lỗi xảy ra.';
};

export const CategoriesPage: React.FC = () => {
  const { logout } = useAuth();
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [keyword, setKeyword] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(async (search = '') => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await listCategories(search);
      setCategories(result.items);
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
    setName('');
    setFormError(null);
  };

  const startEdit = (category: Category) => {
    setEditingId(category.id);
    setName(category.name);
    setFormError(null);
    setNotice(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setNotice(null);

    const trimmed = name.trim();
    if (!trimmed) {
      setFormError('Tên danh mục không được để trống.');
      return;
    }

    setSaving(true);
    try {
      if (editingId) {
        await updateCategory(editingId, trimmed);
        setNotice('Đã đổi tên danh mục.');
      } else {
        await createCategory(trimmed);
        setNotice('Đã thêm danh mục mới.');
      }
      resetForm();
      await load(keyword);
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (category: Category) => {
    setNotice(null);
    setFormError(null);
    const ok = window.confirm(`Bạn có chắc muốn xoá danh mục "${category.name}" không?`);
    if (!ok) return;

    setDeletingId(category.id);
    try {
      await deleteCategory(category.id);
      setNotice(`Đã xoá danh mục "${category.name}".`);
      if (editingId === category.id) resetForm();
      await load(keyword);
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
            <h1>Danh mục sản phẩm</h1>
            <p>Thêm, đổi tên và xoá danh mục.</p>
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
          <h2>{editingId ? 'Đổi tên danh mục' : 'Thêm danh mục'}</h2>
          {formError && <div className="admin-banner error">{formError}</div>}

          <form className="admin-form" onSubmit={handleSubmit}>
            <div className="admin-field">
              <label htmlFor="category-name">Tên danh mục</label>
              <input
                id="category-name"
                type="text"
                value={name}
                maxLength={50}
                onChange={(e) => setName(e.target.value)}
                placeholder="VD: Đồ uống"
                disabled={saving}
              />
            </div>

            <div className="admin-actions">
              <button className="admin-btn primary" type="submit" disabled={saving}>
                {saving ? 'Đang lưu...' : editingId ? 'Lưu thay đổi' : 'Thêm danh mục'}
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
          <h2>Danh sách danh mục</h2>

          <form
            className="inventory-filters"
            onSubmit={(e) => {
              e.preventDefault();
              load(keyword);
            }}
          >
            <input
              type="text"
              className="inventory-search"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="Tìm theo tên danh mục..."
              aria-label="Tìm danh mục"
            />
          </form>

          {loading ? (
            <div className="admin-empty">Đang tải danh sách...</div>
          ) : categories.length === 0 ? (
            <div className="admin-empty">Chưa có danh mục nào.</div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Tên danh mục</th>
                    <th>Số sản phẩm</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map((category) => (
                    <tr key={category.id}>
                      <td>{category.name}</td>
                      <td>{category.productCount}</td>
                      <td>
                        <div className="admin-actions">
                          <button
                            className="admin-btn small"
                            type="button"
                            onClick={() => startEdit(category)}
                            disabled={saving || deletingId === category.id}
                          >
                            Đổi tên
                          </button>
                          <button
                            className="admin-btn small danger"
                            type="button"
                            onClick={() => handleDelete(category)}
                            disabled={deletingId === category.id}
                          >
                            {deletingId === category.id ? 'Đang xoá...' : 'Xoá'}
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
