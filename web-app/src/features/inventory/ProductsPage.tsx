import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError } from '../../services/apiClient';
import { useAuth } from '../../context/AuthContext';
import {
  createProduct,
  deleteProduct,
  getProductImage,
  listCategories,
  listProducts,
  updateProduct,
  updateProductPrice,
  updateProductStatus,
  type Category,
  type Product,
  type ProductStatus,
} from './catalogApi';
import '../admin/admin.css';
import './inventory.css';

const PAGE_SIZE = 20;

interface FormState {
  sku: string;
  name: string;
  category: string;
  unit: string;
  price: string;
  costPrice: string;
  barcode: string;
  minThreshold: string;
}

const EMPTY_FORM: FormState = {
  sku: '',
  name: '',
  category: '',
  unit: '',
  price: '',
  costPrice: '',
  barcode: '',
  minThreshold: '10',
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

export const ProductsPage: React.FC = () => {
  const { logout } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [keyword, setKeyword] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<ProductStatus | ''>('');

  const [categories, setCategories] = useState<Category[]>([]);

  const [editingSku, setEditingSku] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [togglingSku, setTogglingSku] = useState<string | null>(null);
  const [deletingSku, setDeletingSku] = useState<string | null>(null);
  const [priceUpdatingSku, setPriceUpdatingSku] = useState<string | null>(null);
  const [productImages, setProductImages] = useState<Record<string, string | null>>({});

  const loadCategories = useCallback(async () => {
    try {
      const result = await listCategories();
      setCategories(result.items);
    } catch {
      // Không chặn trang nếu danh mục lỗi; bộ lọc sẽ trống.
    }
  }, []);

  const loadProducts = useCallback(
    async (targetPage: number) => {
      setLoading(true);
      setLoadError(null);
      try {
        const result = await listProducts({
          keyword,
          category: categoryFilter,
          status: statusFilter,
          page: targetPage,
          size: PAGE_SIZE,
        });
        setProducts(result.items);
        setTotal(result.total);
        setPage(result.page);
      } catch (err) {
        setLoadError(errorText(err));
      } finally {
        setLoading(false);
      }
    },
    [keyword, categoryFilter, statusFilter]
  );

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  useEffect(() => {
    loadProducts(1);
    // Chỉ tải lại khi bộ lọc thay đổi; đổi trang dùng loadProducts trực tiếp.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyword, categoryFilter, statusFilter]);

  // Tải ảnh thumbnail cho từng sản phẩm khi danh sách đã có
  useEffect(() => {
    if (products.length === 0) return;
    const loaded: Record<string, string | null> = {};
    (async () => {
      for (const product of products) {
        try {
          loaded[product.sku] = await getProductImage(product.sku);
        } catch {
          loaded[product.sku] = null;
        }
        setProductImages(loaded);
      }
      setProductImages(loaded);
    })();
  }, [products]);

  const resetForm = () => {
    setEditingSku(null);
    setForm(EMPTY_FORM);
    setFormError(null);
  };

  const startEdit = (product: Product) => {
    setEditingSku(product.sku);
    setForm({
      sku: product.sku,
      name: product.name,
      category: product.category,
      unit: product.unit,
      price: String(product.price),
      costPrice: product.costPrice === null ? '' : String(product.costPrice),
      barcode: product.barcode ?? '',
      minThreshold: String(product.minThreshold),
    });
    setFormError(null);
    setNotice(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setNotice(null);

    if (!editingSku && !form.sku.trim()) {
      setFormError('Mã SKU không được để trống.');
      return;
    }
    if (!form.name.trim()) {
      setFormError('Tên sản phẩm không được để trống.');
      return;
    }
    if (!form.category.trim()) {
      setFormError('Danh mục không được để trống.');
      return;
    }
    if (!form.unit.trim()) {
      setFormError('Đơn vị không được để trống.');
      return;
    }
    if (form.price.trim() === '' || Number(form.price) < 0 || Number.isNaN(Number(form.price))) {
      setFormError('Giá bán phải là số không âm.');
      return;
    }
    if (form.minThreshold.trim() === '' || Number(form.minThreshold) < 0) {
      setFormError('Ngưỡng tồn kho phải là số nguyên không âm.');
      return;
    }

    const costPrice = form.costPrice.trim() === '' ? null : Number(form.costPrice);
    const price = Number(form.price);

    setSaving(true);
    try {
      if (editingSku) {
        await updateProduct(editingSku, {
          name: form.name.trim(),
          category: form.category.trim(),
          unit: form.unit.trim(),
          price,
          costPrice,
          barcode: form.barcode.trim(),
          minThreshold: Number(form.minThreshold),
        });
        setNotice('Đã cập nhật sản phẩm.');
      } else {
        await createProduct({
          sku: form.sku.trim(),
          name: form.name.trim(),
          category: form.category.trim(),
          unit: form.unit.trim(),
          price,
          costPrice,
          barcode: form.barcode.trim(),
          minThreshold: Number(form.minThreshold),
        });
        setNotice('Đã thêm sản phẩm mới.');
      }
      resetForm();
      await Promise.all([loadProducts(page), loadCategories()]);
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (product: Product) => {
    setNotice(null);
    setLoadError(null);
    const nextStatus: ProductStatus = product.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    const question =
      nextStatus === 'INACTIVE'
        ? `Ngừng bán sản phẩm "${product.name}"? Sản phẩm sẽ không bán được tại quầy POS.`
        : `Bán lại sản phẩm "${product.name}"?`;
    if (!window.confirm(question)) return;

    setTogglingSku(product.sku);
    try {
      await updateProductStatus(product.sku, nextStatus);
      setNotice(
        nextStatus === 'INACTIVE'
          ? `Đã ngừng bán "${product.name}".`
          : `Đã bán lại "${product.name}".`
      );
      await loadProducts(page);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setTogglingSku(null);
    }
  };

  const handleDelete = async (product: Product) => {
    setNotice(null);
    setLoadError(null);
    const ok = window.confirm(
      `Bạn có chắc muốn xoá sản phẩm "${product.name}" (${product.sku})? Chỉ xoá được khi sản phẩm chưa có tồn kho, đơn hàng hay phiếu kho.`
    );
    if (!ok) return;

    setDeletingSku(product.sku);
    try {
      await deleteProduct(product.sku);
      setNotice(`Đã xoá sản phẩm "${product.name}".`);
      if (editingSku === product.sku) resetForm();
      const nextPage = products.length === 1 && page > 1 ? page - 1 : page;
      await loadProducts(nextPage);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setDeletingSku(null);
    }
  };

  const handleUpdatePrice = async (product: Product) => {
    setNotice(null);
    setLoadError(null);
    const currentPrice = product.price;
    const newPrice = window.prompt(
      `Cập nhật giá bán cho "${product.name}" (${product.sku}):`,
      String(currentPrice)
    );
    if (newPrice === null) return;
    const priceNum = Number(newPrice);
    if (newPrice.trim() === '' || Number.isNaN(priceNum) || priceNum < 0) {
      setLoadError('Giá bán phải là số không âm.');
      return;
    }

    if (priceNum === currentPrice) {
      setNotice('Giá không đổi, không cần cập nhật.');
      return;
    }

    setPriceUpdatingSku(product.sku);
    try {
      await updateProductPrice(product.sku, priceNum);
      setNotice(`Đã cập nhật giá "${product.name}" thành ${formatMoney(priceNum)}.`);
      try {
        const image = await getProductImage(product.sku);
        setProductImages((prev) => ({ ...prev, [product.sku]: image }));
      } catch {
        // Ảnh không quan trọng; bỏ qua lỗi.
      }
      await loadProducts(page);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setPriceUpdatingSku(null);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="admin-shell">
      <div className="admin-container">
        <div className="admin-topbar">
          <div>
            <h1>Sản phẩm</h1>
            <p>Tìm kiếm, thêm, sửa và ngừng bán sản phẩm.</p>
          </div>
          <nav className="admin-nav">
            <Link className="admin-link" to="/admin/stores">
              Chi nhánh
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
        {priceUpdatingSku && (
          <div className="admin-banner">
            Cập nhật giá sản phẩm "{productImages[priceUpdatingSku] ?? priceUpdatingSku}"...
          </div>
        )}
        {loadError && <div className="admin-banner error">{loadError}</div>}

        <div className="admin-card">
          <h2>{editingSku ? `Sửa sản phẩm ${editingSku}` : 'Thêm sản phẩm'}</h2>
          {formError && <div className="admin-banner error">{formError}</div>}

          <form className="admin-form inventory-form-grid" onSubmit={handleSubmit}>
            <div className="admin-field">
              <label htmlFor="product-sku">Mã SKU</label>
              <input
                id="product-sku"
                type="text"
                value={form.sku}
                maxLength={20}
                onChange={(e) => setForm({ ...form, sku: e.target.value })}
                placeholder="VD: SP-100"
                disabled={saving || !!editingSku}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="product-name">Tên sản phẩm</label>
              <input
                id="product-name"
                type="text"
                value={form.name}
                maxLength={160}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="VD: Nước suối Aquafina 500ml"
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="product-category">Danh mục</label>
              <input
                id="product-category"
                type="text"
                list="product-category-options"
                value={form.category}
                maxLength={50}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                placeholder="Chọn hoặc nhập danh mục mới"
                disabled={saving}
              />
              <datalist id="product-category-options">
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.name} />
                ))}
              </datalist>
            </div>
            <div className="admin-field">
              <label htmlFor="product-unit">Đơn vị</label>
              <input
                id="product-unit"
                type="text"
                value={form.unit}
                maxLength={20}
                onChange={(e) => setForm({ ...form, unit: e.target.value })}
                placeholder="VD: chai, hộp, kg"
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="product-price">Giá bán (đ)</label>
              <input
                id="product-price"
                type="number"
                min={0}
                step={100}
                value={form.price}
                onChange={(e) => setForm({ ...form, price: e.target.value })}
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="product-cost">Giá nhập (đ)</label>
              <input
                id="product-cost"
                type="number"
                min={0}
                step={100}
                value={form.costPrice}
                onChange={(e) => setForm({ ...form, costPrice: e.target.value })}
                placeholder="Không bắt buộc"
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="product-barcode">Mã vạch</label>
              <input
                id="product-barcode"
                type="text"
                value={form.barcode}
                maxLength={50}
                onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                placeholder="Không bắt buộc"
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="product-min">Ngưỡng tồn tối thiểu</label>
              <input
                id="product-min"
                type="number"
                min={0}
                step={1}
                value={form.minThreshold}
                onChange={(e) => setForm({ ...form, minThreshold: e.target.value })}
                disabled={saving}
              />
            </div>

            <div className="admin-actions inventory-form-actions">
              <button className="admin-btn primary" type="submit" disabled={saving}>
                {saving ? 'Đang lưu...' : editingSku ? 'Lưu thay đổi' : 'Thêm sản phẩm'}
              </button>
              {editingSku && (
                <button className="admin-btn" type="button" onClick={resetForm} disabled={saving}>
                  Hủy sửa
                </button>
              )}
            </div>
          </form>
        </div>

        <div className="admin-card">
          <h2>Danh sách sản phẩm</h2>

          <form
            className="inventory-filters"
            onSubmit={(e) => {
              e.preventDefault();
              loadProducts(1);
            }}
          >
            <input
              type="text"
              className="inventory-search"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="Tìm theo tên, SKU hoặc mã vạch..."
              aria-label="Tìm sản phẩm"
            />
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Lọc theo danh mục"
            >
              <option value="">Tất cả danh mục</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.name}>
                  {cat.name}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as ProductStatus | '')}
              aria-label="Lọc theo trạng thái"
            >
              <option value="">Tất cả trạng thái</option>
              <option value="ACTIVE">Đang bán</option>
              <option value="INACTIVE">Ngừng bán</option>
            </select>
          </form>

          {loading ? (
            <div className="admin-empty">Đang tải danh sách...</div>
          ) : products.length === 0 ? (
            <div className="admin-empty">Không có sản phẩm nào.</div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th>Tên sản phẩm</th>
                    <th>Hình</th>
                    <th>Danh mục</th>
                    <th>Đơn vị</th>
                    <th>Giá bán</th>
                    <th>Giá nhập</th>
                    <th>Tồn tối thiểu</th>
                    <th>Trạng thái</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((product) => (
                    <tr key={product.sku}>
                      <td>{product.sku}</td>
                      <td>{product.name}</td>
                      <td>{product.category}</td>
                      <td>{product.unit}</td>
                                            <td>
                        {productImages[product.sku] ? (
                          <img
                            src={productImages[product.sku]!}
                            alt={product.name}
                            className="product-thumb"
                          />
                        ) : (
                          <span className="admin-muted">Không có ảnh</span>
                        )}
                      </td>
                      <td>{formatMoney(product.price)}</td>
                      <td>{formatMoney(product.costPrice)}</td>
                      <td>{product.minThreshold}</td>
                      <td>
                        <span
                          className={
                            product.status === 'ACTIVE'
                              ? 'admin-badge'
                              : 'admin-badge inactive'
                          }
                        >
                          {product.status === 'ACTIVE' ? 'Đang bán' : 'Ngừng bán'}
                        </span>
                      </td>
                      <td>
                        <div className="admin-actions">
                          <button
                            className="admin-btn small"
                            type="button"
                            onClick={() => startEdit(product)}
                            disabled={saving || togglingSku === product.sku}
                          >
                            Sửa
                          </button>
                          <button
                            className={
                              product.status === 'ACTIVE'
                                ? 'admin-btn small danger'
                                : 'admin-btn small'
                            }
                            type="button"
                            onClick={() => handleToggleStatus(product)}
                            disabled={togglingSku === product.sku}
                          >
                            {togglingSku === product.sku
                              ? 'Đang lưu...'
                              : product.status === 'ACTIVE'
                                ? 'Ngừng bán'
                                : 'Bán lại'}
                          </button>
                          <button
                            className="admin-btn small danger"
                            type="button"
                            onClick={() => void handleDelete(product)}
                            disabled={deletingSku === product.sku || saving}
                          >
                            {deletingSku === product.sku ? 'Đang xoá...' : 'Xoá'}
                          </button>
                          <button
                            className="admin-btn small secondary"
                            type="button"
                            onClick={() => void handleUpdatePrice(product)}
                            disabled={priceUpdatingSku === product.sku || saving}
                          >
                            {priceUpdatingSku === product.sku ? 'Đang lưu...' : 'Cập nhật giá'}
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
              Tổng {total} sản phẩm · Trang {page}/{totalPages}
            </span>
            <div className="admin-actions">
              <button
                className="admin-btn small"
                type="button"
                onClick={() => loadProducts(page - 1)}
                disabled={loading || page <= 1}
              >
                ← Trang trước
              </button>
              <button
                className="admin-btn small"
                type="button"
                onClick={() => loadProducts(page + 1)}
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
