import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError } from '../../services/apiClient';
import { useAuth } from '../../context/AuthContext';
import { listStores, type Store } from './storesApi';
import {
  PERMISSION_KEYS,
  createUser,
  deleteUser,
  listUsers,
  lockUser,
  resetUserPassword,
  unlockUser,
  updateUser,
  updateUserPermissions,
  type UserItem,
  type UserPermissions,
  type UserRoleKey,
} from './usersApi';
import './admin.css';
import '../inventory/inventory.css';

const errorText = (err: unknown): string => {
  if (err instanceof ApiClientError) {
    const fieldMessage = err.fields ? Object.values(err.fields)[0] : null;
    return fieldMessage || err.message;
  }
  return err instanceof Error ? err.message : 'Có lỗi xảy ra.';
};

const EMPTY_FORM = {
  name: '',
  email: '',
  phone: '',
  citizenId: '',
  branchId: '',
  role: 'STAFF' as UserRoleKey,
  password: '',
  isCashier: false,
};

const ALL_FALSE: UserPermissions = {
  orders: false,
  products: false,
  pricing: false,
  import: false,
  inventory: false,
  revenue: false,
  staff: false,
};

const roleKeyOf = (role: string): UserRoleKey =>
  role === 'Quản lý' || role === 'MANAGER' ? 'MANAGER' : 'STAFF';

export const UsersPage: React.FC = () => {
  const { user: currentUser, logout } = useAuth();
  const isAdmin = currentUser?.role === 'ADMIN';

  const [users, setUsers] = useState<UserItem[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [permUserId, setPermUserId] = useState<string | null>(null);
  const [permState, setPermState] = useState<UserPermissions>(ALL_FALSE);
  const [savingPerm, setSavingPerm] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [tempPassword, setTempPassword] = useState<{
    name: string;
    password: string;
  } | null>(null);

  const storeName = (id: string): string =>
    stores.find((store) => store.id === id)?.name ?? id;

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setUsers(await listUsers());
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    listStores()
      .then((items) => setStores(items))
      .catch(() => setStores([]));
  }, [load]);

  const resetForm = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
  };

  const startEdit = (item: UserItem) => {
    setEditingId(item.id);
    setForm({
      ...EMPTY_FORM,
      name: item.name,
      email: item.email,
      phone: item.phone ?? '',
      branchId: item.branchId,
      role: roleKeyOf(item.role),
      isCashier: item.isCashier,
    });
    setFormError(null);
    setNotice(null);
    setPermUserId(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setNotice(null);

    const name = form.name.trim();
    const email = form.email.trim();
    const phone = form.phone.trim();
    if (!name) return setFormError('Họ tên không được để trống.');
    if (!email) return setFormError('Email không được để trống.');
    if (!phone) return setFormError('Số điện thoại không được để trống.');
    if (!editingId && !form.branchId) return setFormError('Vui lòng chọn chi nhánh.');
    if (!editingId && form.citizenId.trim() && !/^\d{12}$/.test(form.citizenId.trim())) {
      return setFormError('CCCD phải gồm đúng 12 chữ số.');
    }
    if (!editingId && form.password.trim() && form.password.trim().length < 6) {
      return setFormError('Mật khẩu cần ít nhất 6 ký tự.');
    }

    setSaving(true);
    try {
      if (editingId) {
        await updateUser(editingId, { name, email, phone });
        setNotice('Đã cập nhật thông tin người dùng.');
      } else {
        await createUser({
          name,
          email,
          phone,
          citizenId: form.citizenId.trim() || undefined,
          branchId: form.branchId,
          role: isAdmin ? form.role : 'STAFF',
          password: form.password.trim() || undefined,
          isCashier: form.isCashier,
        });
        setNotice('Đã thêm người dùng mới.');
      }
      resetForm();
      await load();
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const startPermissions = (item: UserItem) => {
    if (permUserId === item.id) {
      setPermUserId(null);
      return;
    }
    setPermUserId(item.id);
    setPermState({ ...ALL_FALSE, ...item.permissions });
    setNotice(null);
  };

  const handleSavePermissions = async () => {
    if (!permUserId) return;
    setSavingPerm(true);
    setNotice(null);
    setLoadError(null);
    try {
      const role: UserRoleKey = permState.staff ? 'MANAGER' : 'STAFF';
      await updateUserPermissions(permUserId, role, permState);
      setNotice('Đã lưu phân quyền người dùng.');
      setPermUserId(null);
      await load();
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setSavingPerm(false);
    }
  };

  const handleToggleLock = async (item: UserItem) => {
    setNotice(null);
    setLoadError(null);
    const locked = item.status === 'LOCKED';
    if (!locked) {
      const reason =
        window.prompt(`Lý do khoá tài khoản "${item.name}" (không bắt buộc):`, '') ?? null;
      if (reason === null) return;
      setBusyId(item.id);
      try {
        await lockUser(item.id, reason.trim());
        setNotice(`Đã khoá tài khoản "${item.name}".`);
        await load();
      } catch (err) {
        setLoadError(errorText(err));
      } finally {
        setBusyId(null);
      }
      return;
    }
    if (!window.confirm(`Mở khoá tài khoản "${item.name}"?`)) return;
    setBusyId(item.id);
    try {
      await unlockUser(item.id);
      setNotice(`Đã mở khoá tài khoản "${item.name}".`);
      await load();
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleResetPassword = async (item: UserItem) => {
    setNotice(null);
    setLoadError(null);
    if (
      !window.confirm(
        `Đặt lại mật khẩu cho "${item.name}"? Mật khẩu cũ sẽ không dùng được nữa.`
      )
    ) {
      return;
    }
    setBusyId(item.id);
    try {
      const result = await resetUserPassword(item.id);
      setTempPassword({ name: item.name, password: result.temporaryPassword });
      setNotice(`Đã đặt lại mật khẩu cho "${item.name}".`);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyTempPassword = async () => {
    if (!tempPassword) return;
    try {
      await navigator.clipboard.writeText(tempPassword.password);
      setNotice('Đã sao chép mật khẩu tạm.');
    } catch {
      setNotice('Không sao chép được, hãy chọn và sao chép thủ công.');
    }
  };

  const handleDelete = async (item: UserItem) => {
    setNotice(null);
    setLoadError(null);
    if (
      !window.confirm(
        `Bạn có chắc muốn xoá người dùng "${item.name}"? Tài khoản đăng nhập sẽ bị xoá.`
      )
    ) {
      return;
    }
    setBusyId(item.id);
    try {
      await deleteUser(item.id);
      setNotice(`Đã xoá người dùng "${item.name}".`);
      if (editingId === item.id) resetForm();
      if (permUserId === item.id) setPermUserId(null);
      await load();
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setBusyId(null);
    }
  };

  const permUser = users.find((item) => item.id === permUserId) ?? null;

  return (
    <div className="admin-shell">
      <div className="admin-container">
        <div className="admin-topbar">
          <div>
            <h1>Quản lý người dùng</h1>
            <p>Thêm, sửa, phân quyền, khoá và xoá tài khoản nhân viên.</p>
          </div>
          <nav className="admin-nav">
            <Link className="admin-link" to="/admin/stores">
              Chi nhánh
            </Link>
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

        {tempPassword && (
          <div className="admin-card temp-password-box">
            <h2>Mật khẩu tạm của {tempPassword.name}</h2>
            <p>
              Mật khẩu này chỉ hiện một lần. Hãy sao chép và gửi lại cho nhân viên; khi
              nhân viên đăng nhập, họ nên đổi mật khẩu.
            </p>
            <div className="admin-actions">
              <code className="temp-password-value">{tempPassword.password}</code>
              <button
                className="admin-btn"
                type="button"
                onClick={() => void handleCopyTempPassword()}
              >
                Sao chép
              </button>
              <button
                className="admin-btn"
                type="button"
                onClick={() => setTempPassword(null)}
              >
                Đã ghi lại, đóng
              </button>
            </div>
          </div>
        )}

        <div className="admin-card">
          <h2>{editingId ? 'Sửa người dùng' : 'Thêm người dùng'}</h2>
          {formError && <div className="admin-banner error">{formError}</div>}

          <form className="admin-form inventory-form-grid" onSubmit={handleSubmit}>
            <div className="admin-field">
              <label htmlFor="user-name">Họ tên</label>
              <input
                id="user-name"
                type="text"
                value={form.name}
                maxLength={120}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="VD: Nguyễn Văn Bình"
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="user-email">Email</label>
              <input
                id="user-email"
                type="email"
                value={form.email}
                maxLength={120}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="nhanvien@cuahang.vn"
                disabled={saving}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="user-phone">Số điện thoại</label>
              <input
                id="user-phone"
                type="text"
                value={form.phone}
                maxLength={20}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="09xx xxx xxx"
                disabled={saving}
              />
            </div>
            {!editingId && (
              <>
                <div className="admin-field">
                  <label htmlFor="user-citizen">CCCD (không bắt buộc)</label>
                  <input
                    id="user-citizen"
                    type="text"
                    value={form.citizenId}
                    maxLength={12}
                    onChange={(e) => setForm({ ...form, citizenId: e.target.value })}
                    placeholder="12 chữ số"
                    disabled={saving}
                  />
                </div>
                <div className="admin-field">
                  <label htmlFor="user-branch">Chi nhánh</label>
                  <select
                    id="user-branch"
                    value={form.branchId}
                    onChange={(e) => setForm({ ...form, branchId: e.target.value })}
                    disabled={saving}
                  >
                    <option value="">-- Chọn chi nhánh --</option>
                    {stores.map((store) => (
                      <option key={store.id} value={store.id}>
                        {store.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="admin-field">
                  <label htmlFor="user-role">Vai trò</label>
                  <select
                    id="user-role"
                    value={form.role}
                    onChange={(e) => setForm({ ...form, role: e.target.value as UserRoleKey })}
                    disabled={saving || !isAdmin}
                  >
                    <option value="STAFF">Nhân viên</option>
                    {isAdmin && <option value="MANAGER">Quản lý</option>}
                  </select>
                </div>
                <div className="admin-field">
                  <label htmlFor="user-password">Mật khẩu ban đầu (không bắt buộc)</label>
                  <input
                    id="user-password"
                    type="text"
                    value={form.password}
                    maxLength={64}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    placeholder="Để trống → mật khẩu mặc định 123456"
                    disabled={saving}
                  />
                </div>
              </>
            )}
            {!editingId && (
              <label className="admin-checkbox">
                <input
                  type="checkbox"
                  checked={form.isCashier}
                  onChange={(e) => setForm({ ...form, isCashier: e.target.checked })}
                  disabled={saving}
                />
                Là nhân viên thu ngân
              </label>
            )}

            <div className="admin-actions inventory-form-actions">
              <button className="admin-btn primary" type="submit" disabled={saving}>
                {saving ? 'Đang lưu...' : editingId ? 'Lưu thay đổi' : 'Thêm người dùng'}
              </button>
              {editingId && (
                <button className="admin-btn" type="button" onClick={resetForm} disabled={saving}>
                  Hủy sửa
                </button>
              )}
            </div>
          </form>
        </div>

        {permUser && (
          <div className="admin-card">
            <h2>Phân quyền cho {permUser.name}</h2>
            <p style={{ color: 'var(--muted)', fontSize: 13 }}>
              Tích &quot;Quản lý nhân viên&quot; để đặt vai trò Quản lý. Nhân viên thường không
              có quyền Giá bán và Quản lý nhân viên.
            </p>
            <div className="inventory-form-grid" style={{ margin: '12px 0' }}>
              {PERMISSION_KEYS.map(({ key, label }) => (
                <label className="admin-checkbox" key={key}>
                  <input
                    type="checkbox"
                    checked={permState[key]}
                    onChange={(e) =>
                      setPermState({ ...permState, [key]: e.target.checked })
                    }
                    disabled={savingPerm}
                  />
                  {label}
                </label>
              ))}
            </div>
            <div className="admin-actions">
              <button
                className="admin-btn primary"
                type="button"
                onClick={() => void handleSavePermissions()}
                disabled={savingPerm}
              >
                {savingPerm ? 'Đang lưu...' : 'Lưu phân quyền'}
              </button>
              <button
                className="admin-btn"
                type="button"
                onClick={() => setPermUserId(null)}
                disabled={savingPerm}
              >
                Hủy
              </button>
            </div>
          </div>
        )}

        <div className="admin-card">
          <h2>Danh sách người dùng</h2>
          {loading ? (
            <div className="admin-empty">Đang tải danh sách...</div>
          ) : users.length === 0 ? (
            <div className="admin-empty">Chưa có người dùng nào.</div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Mã</th>
                    <th>Họ tên</th>
                    <th>Email</th>
                    <th>SĐT</th>
                    <th>Chi nhánh</th>
                    <th>Vai trò</th>
                    <th>Trạng thái</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((item) => (
                    <tr key={item.id}>
                      <td>{item.code}</td>
                      <td>
                        {item.name} {item.isCashier && <span className="admin-badge">Thu ngân</span>}
                      </td>
                      <td>{item.email}</td>
                      <td>{item.phone ?? '—'}</td>
                      <td>
                        {(item.branchIds?.length ? item.branchIds : [item.branchId])
                          .map(storeName)
                          .join(', ')}
                      </td>
                      <td>{item.role}</td>
                      <td>
                        <span
                          className={
                            item.status === 'LOCKED'
                              ? 'admin-badge inactive'
                              : 'admin-badge'
                          }
                        >
                          {item.status === 'LOCKED' ? 'Đã khoá' : 'Hoạt động'}
                        </span>
                      </td>
                      <td>
                        <div className="admin-actions">
                          <button
                            className="admin-btn small"
                            type="button"
                            onClick={() => startEdit(item)}
                            disabled={busyId === item.id || saving}
                          >
                            Sửa
                          </button>
                          {isAdmin && (
                            <button
                              className="admin-btn small"
                              type="button"
                              onClick={() => startPermissions(item)}
                              disabled={busyId === item.id || savingPerm}
                            >
                              Phân quyền
                            </button>
                          )}
                          {(isAdmin ||
                            (roleKeyOf(item.role) !== 'MANAGER' &&
                              item.id !== currentUser?.userId)) && (
                            <button
                              className="admin-btn small"
                              type="button"
                              onClick={() => void handleResetPassword(item)}
                              disabled={busyId === item.id}
                            >
                              {busyId === item.id ? 'Đang lưu...' : 'Đặt lại mật khẩu'}
                            </button>
                          )}
                          <button
                            className={
                              item.status === 'LOCKED'
                                ? 'admin-btn small'
                                : 'admin-btn small danger'
                            }
                            type="button"
                            onClick={() => void handleToggleLock(item)}
                            disabled={busyId === item.id}
                          >
                            {busyId === item.id
                              ? 'Đang lưu...'
                              : item.status === 'LOCKED'
                                ? 'Mở khoá'
                                : 'Khoá'}
                          </button>
                          <button
                            className="admin-btn small danger"
                            type="button"
                            onClick={() => void handleDelete(item)}
                            disabled={busyId === item.id || item.id === currentUser?.userId}
                          >
                            Xoá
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
