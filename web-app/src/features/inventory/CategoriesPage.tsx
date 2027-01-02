import React, { useCallback, useEffect, useState } from 'react';
import { AppLayout } from '../../components/AppLayout';
import { ApiClientError } from '../../services/apiClient';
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
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [keyword, setKeyword] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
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
    void load();
  }, [load]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setFormError(null);
  };

  const startEdit = (category: Category) => {
    setEditingId(category.id);
    setName(category.name);
    setDescription(category.description ?? '');
    setFormError(null);
    setNotice(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setNotice(null);

    const trimmed = name.trim();
    const trimmedDesc = description.trim();
    if (!trimmed) {
      setFormError('Tên danh mục không được để trống.');
      return;
    }
    if (trimmedDesc.length > 200) {
      setFormError('Mô tả danh mục tối đa 200 ký tự.');
      return;
    }

    setSaving(true);
    try {
      if (editingId) {
        await updateCategory(editingId, trimmed, trimmedDesc);
        setNotice('Đã cập nhật danh mục.');
      } else {
        await createCategory(trimmed, trimmedDesc);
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
    <AppLayout
      title="Danh mục sản phẩm"
      subtitle="Thêm mới, cập nhật tên/mô tả và quản lý danh mục hàng hóa."
    >
      {notice && <div className="admin-banner success">{notice}</div>}
      {loadError && <div className="admin-banner error">{loadError}</div>}

      <div className="admin-card">
        <h2>{editingId ? 'Sửa danh mục' : 'Thêm danh mục mới'}</h2>
        {formError && <div className="admin-banner error">{formError}</div>}

        <form className="admin-form inventory-form-grid" onSubmit={handleSubmit}>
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
          <div className="admin-field">
            <label htmlFor="category-description">Mô tả (tùy chọn)</label>
            <input
              id="category-description"
              type="text"
              value={description}
              maxLength={200}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="VD: Nước giải khát, trà, cà phê đóng chai..."
              disabled={saving}
            />
          </div>

          <div className="admin-actions inventory-form-actions">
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
        <h2>Danh sách danh mục ({categories.length})</h2>

        <form
          className="inventory-filters"
          onSubmit={(e) => {
            e.preventDefault();
            void load(keyword);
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
          <button type="submit" className="admin-btn primary" disabled={loading}>
            Tìm kiếm
          </button>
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
                  <th>Mô tả</th>
                  <th>Số sản phẩm</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {categories.map((category) => (
                  <tr key={category.id}>
                    <td>
                      <strong>{category.name}</strong>
                    </td>
                    <td>{category.description?.trim() ? category.description : '—'}</td>
                    <td>
                      <span className="admin-badge info">{category.productCount} SP</span>
                    </td>
                    <td>
                      <div className="admin-actions">
                        <button
                          className="admin-btn small"
                          type="button"
                          onClick={() => startEdit(category)}
                          disabled={saving || deletingId === category.id}
                        >
                          Sửa
                        </button>
                        <button
                          className="admin-btn small danger"
                          type="button"
                          onClick={() => void handleDelete(category)}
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
    </AppLayout>
  );
};
