import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AppLayout } from '../../components/AppLayout';
import { useAuth } from '../../context/AuthContext';
import { ApiClientError } from '../../services/apiClient';
import { listStores, type Store } from './storesApi';
import {
  DEFAULT_PERMISSIONS_BY_ROLE,
  PERMISSION_KEYS,
  createUser,
  deleteUser,
  listOnDutyStaff,
  listUsers,
  lockUser,
  resetUserPassword,
  unlockUser,
  updateUser,
  updateUserPermissions,
  type OnDutyStaffItem,
  type UserItem,
  type UserPermissions,
  type UserRoleKey,
} from './usersApi';
import './admin.css';
import '../inventory/inventory.css';

const PAGE_SIZE = 10;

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

const EMPTY_FORM = {
  name: '',
  email: '',
  phone: '',
  citizenId: '',
  branchId: '',
  branchIds: [] as string[],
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
  const { user: currentUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const isAdmin = currentUser?.role === 'ADMIN';

  const initialTab = searchParams.get('tab') === 'on-duty' ? 'on-duty' : 'list';
  const [activeTab, setActiveTab] = useState<'list' | 'on-duty'>(initialTab);

  const [users, setUsers] = useState<UserItem[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Tìm kiếm, lọc & phân trang cho danh sách user
  const [keyword, setKeyword] = useState('');
  const [storeFilter, setStoreFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState<'' | UserRoleKey>('');
  const [page, setPage] = useState(1);

  // Tab Nhân viên đang trong ca (On-Duty)
  const [onDutyStoreId, setOnDutyStoreId] = useState<string>('');
  const [onDutyList, setOnDutyList] = useState<OnDutyStaffItem[]>([]);
  const [onDutyLoading, setOnDutyLoading] = useState(false);
  const [onDutyError, setOnDutyError] = useState<string | null>(null);

  // Form thêm / sửa user
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingOriginalRole, setEditingOriginalRole] = useState<UserRoleKey>('STAFF');
  const [editingOriginalPermissions, setEditingOriginalPermissions] =
    useState<UserPermissions>(ALL_FALSE);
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

  const storeName = (id: string | undefined): string => {
    if (!id) return '—';
    return stores.find((store) => store.id === id)?.name ?? id;
  };

  const switchTab = (tab: 'list' | 'on-duty') => {
    setActiveTab(tab);
    if (tab === 'on-duty') {
      setSearchParams({ tab: 'on-duty' });
    } else {
      setSearchParams({});
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await listUsers(isAdmin && storeFilter ? storeFilter : undefined);
      setUsers(list);
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [isAdmin, storeFilter]);

  const loadOnDuty = useCallback(async () => {
    setOnDutyLoading(true);
    setOnDutyError(null);
    try {
      const targetStore = isAdmin ? onDutyStoreId || undefined : currentUser?.storeId || undefined;
      const items = await listOnDutyStaff(targetStore);
      setOnDutyList(items);
    } catch (err) {
      setOnDutyError(errorText(err));
    } finally {
      setOnDutyLoading(false);
    }
  }, [isAdmin, onDutyStoreId, currentUser?.storeId]);

  useEffect(() => {
    listStores()
      .then((items) => setStores(items))
      .catch(() => setStores([]));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadOnDuty();
  }, [loadOnDuty]);

  useEffect(() => {
    setPage(1);
  }, [keyword, storeFilter, roleFilter]);

  const filteredUsers = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return users.filter((item) => {
      if (roleFilter && roleKeyOf(item.role) !== roleFilter) return false;
      if (storeFilter) {
        const assigned = item.branchIds?.length ? item.branchIds : [item.branchId];
        if (!assigned.includes(storeFilter)) return false;
      }
      if (!kw) return true;
      return (
        item.name.toLowerCase().includes(kw) ||
        item.email.toLowerCase().includes(kw) ||
        item.code.toLowerCase().includes(kw) ||
        (item.phone ?? '').toLowerCase().includes(kw)
      );
    });
  }, [users, keyword, storeFilter, roleFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedUsers = useMemo(
    () => filteredUsers.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredUsers, safePage]
  );

  const resetForm = () => {
    setEditingId(null);
    setForm({
      ...EMPTY_FORM,
      branchId: !isAdmin && currentUser?.storeId ? currentUser.storeId : '',
      branchIds: !isAdmin && currentUser?.storeId ? [currentUser.storeId] : [],
    });
    setFormError(null);
  };

  const startEdit = (item: UserItem) => {
    const assigned = item.branchIds?.length ? item.branchIds : [item.branchId];
    const currentRole = roleKeyOf(item.role);
    setEditingId(item.id);
    setEditingOriginalRole(currentRole);
    setEditingOriginalPermissions({ ...ALL_FALSE, ...item.permissions });
    setForm({
      ...EMPTY_FORM,
      name: item.name,
      email: item.email,
      phone: item.phone ?? '',
      branchId: item.branchId,
      branchIds: assigned,
      role: currentRole,
      isCashier: item.isCashier,
    });
    setFormError(null);
    setNotice(null);
    setPermUserId(null);
  };

  const handlePrimaryBranchChange = (nextBranchId: string) => {
    setForm((prev) => {
      if (!nextBranchId) {
        return { ...prev, branchId: '', branchIds: [] };
      }
      const nextBranchIds = isAdmin
        ? Array.from(new Set([...prev.branchIds, nextBranchId]))
        : [nextBranchId];
      return { ...prev, branchId: nextBranchId, branchIds: nextBranchIds };
    });
  };

  const toggleAssignedBranch = (branchId: string) => {
    if (!isAdmin) return;
    setForm((prev) => {
      const exists = prev.branchIds.includes(branchId);
      let nextIds = exists
        ? prev.branchIds.filter((id) => id !== branchId)
        : [...prev.branchIds, branchId];
      let nextPrimary = prev.branchId;
      if (exists && prev.branchId === branchId) {
        nextPrimary = nextIds[0] ?? '';
      }
      if (!nextPrimary && nextIds.length > 0) {
        nextPrimary = nextIds[0];
      }
      if (nextPrimary && !nextIds.includes(nextPrimary)) {
        nextIds = [nextPrimary, ...nextIds];
      }
      return { ...prev, branchId: nextPrimary, branchIds: nextIds };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setNotice(null);

    const name = form.name.trim();
    const email = form.email.trim();
    const phone = form.phone.trim();
    const effectiveBranchId = form.branchId || (!isAdmin ? currentUser?.storeId ?? '' : '');
    const effectiveBranchIds = isAdmin
      ? Array.from(new Set([effectiveBranchId, ...form.branchIds].filter(Boolean)))
      : effectiveBranchId
        ? [effectiveBranchId]
        : [];

    if (!name) return setFormError('Họ tên không được để trống.');
    if (!email) return setFormError('Email không được để trống.');
    if (!phone) return setFormError('Số điện thoại không được để trống.');
    if (!effectiveBranchId) return setFormError('Vui lòng chọn chi nhánh chính.');
    if (!editingId && form.citizenId.trim() && !/^\d{12}$/.test(form.citizenId.trim())) {
      return setFormError('CCCD phải gồm đúng 12 chữ số.');
    }
    if (!editingId && form.password.trim() && form.password.trim().length < 6) {
      return setFormError('Mật khẩu cần ít nhất 6 ký tự.');
    }

    setSaving(true);
    try {
      if (editingId) {
        await updateUser(editingId, {
          name,
          email,
          phone,
          branchId: effectiveBranchId,
          branchIds: effectiveBranchIds,
          ...(isAdmin ? { role: form.role } : {}),
        });
        // Nếu Admin đổi vai trò trong form Sửa, đồng bộ quyền tương ứng qua /permissions
        if (isAdmin && form.role !== editingOriginalRole) {
          const nextPerms: UserPermissions = {
            ...DEFAULT_PERMISSIONS_BY_ROLE[form.role],
            ...editingOriginalPermissions,
            staff: form.role === 'MANAGER',
            pricing: form.role === 'MANAGER' ? editingOriginalPermissions.pricing : false,
          };
          await updateUserPermissions(editingId, form.role, nextPerms);
        }
        setNotice('Đã cập nhật thông tin, vai trò & chi nhánh người dùng.');
      } else {
        await createUser({
          name,
          email,
          phone,
          citizenId: form.citizenId.trim() || undefined,
          branchId: effectiveBranchId,
          branchIds: effectiveBranchIds,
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
      if (result.data?.temporaryPassword) {
        setTempPassword({ name: item.name, password: result.data.temporaryPassword });
      }
      setNotice(result.message || `Đã đặt lại mật khẩu cho "${item.name}".`);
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
    <AppLayout
      title="Nhân viên & Trực ca"
      subtitle="Quản lý hồ sơ nhân viên, phân công nhiều chi nhánh, phân quyền, khoá tài khoản và theo dõi nhân viên đang trong ca."
    >
      <div className="admin-tabs">
        <button
          type="button"
          className={`admin-tab ${activeTab === 'list' ? 'active' : ''}`}
          onClick={() => switchTab('list')}
        >
          Danh sách nhân viên ({users.length})
        </button>
        <button
          type="button"
          className={`admin-tab ${activeTab === 'on-duty' ? 'active' : ''}`}
          onClick={() => switchTab('on-duty')}
        >
          Nhân viên đang trong ca (On-Duty: {onDutyList.length})
        </button>
      </div>

      {activeTab === 'on-duty' ? (
        <div className="admin-card">
          <div className="admin-card-head">
            <h2>Nhân viên đang trong ca ({onDutyList.length})</h2>
            <div className="admin-actions">
              {isAdmin && (
                <select
                  value={onDutyStoreId}
                  onChange={(e) => setOnDutyStoreId(e.target.value)}
                  aria-label="Lọc chi nhánh đang trực"
                  style={{
                    padding: '7px 10px',
                    borderRadius: 8,
                    border: '1px solid var(--border-strong)',
                  }}
                >
                  <option value="">Tất cả chi nhánh</option>
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                className="admin-btn primary small"
                onClick={() => void loadOnDuty()}
                disabled={onDutyLoading}
              >
                {onDutyLoading ? 'Đang tải...' : 'Làm mới'}
              </button>
            </div>
          </div>

          {onDutyError && <div className="admin-banner error">{onDutyError}</div>}

          {onDutyLoading ? (
            <div className="admin-empty">Đang kiểm tra nhân viên đang trong ca...</div>
          ) : onDutyList.length === 0 ? (
            <div className="admin-empty">
              Hiện chưa có thu ngân / nhân viên nào đang hoạt động trong cửa sổ trực ca.
            </div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Mã NV</th>
                    <th>Họ tên</th>
                    <th>Vai trò</th>
                    <th>Chi nhánh</th>
                    <th>Số điện thoại</th>
                    <th>Giờ bắt đầu ca (loginAt)</th>
                    <th>Hoạt động gần nhất</th>
                    <th>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {onDutyList.map((member, idx) => {
                    const rowId = member.id ?? member.userId ?? String(idx);
                    const displayName =
                      member.name ?? member.fullName ?? member.email ?? rowId;
                    return (
                      <tr key={rowId}>
                        <td>{member.code ?? rowId}</td>
                        <td>
                          <strong>{displayName}</strong>
                          {member.isCashier && (
                            <span className="admin-badge info" style={{ marginLeft: 6 }}>
                              Thu ngân
                            </span>
                          )}
                        </td>
                        <td>{member.role ?? 'Thu ngân / Nhân viên'}</td>
                        <td>{member.branchName ?? storeName(member.branchId ?? member.storeId)}</td>
                        <td>{member.phone ?? '—'}</td>
                        <td>{formatDateTime(member.loginAt ?? member.lastLoginAt)}</td>
                        <td>{formatDateTime(member.lastActivePosAt ?? member.lastActiveAt)}</td>
                        <td>
                          <span className="admin-badge">Đang trong ca</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <>
          {notice && <div className="admin-banner success">{notice}</div>}
          {loadError && <div className="admin-banner error">{loadError}</div>}

          {tempPassword && (
            <div className="admin-card temp-password-box">
              <h2>Mật khẩu tạm của {tempPassword.name}</h2>
              <p>
                Mật khẩu này chỉ hiện một lần. Hãy sao chép và gửi lại cho nhân viên; khi nhân
                viên đăng nhập, họ nên đổi mật khẩu.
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
            <h2>{editingId ? 'Sửa thông tin người dùng' : 'Thêm người dùng mới'}</h2>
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

              <div className="admin-field">
                <label htmlFor="user-branch">Chi nhánh chính</label>
                <select
                  id="user-branch"
                  value={form.branchId}
                  onChange={(e) => handlePrimaryBranchChange(e.target.value)}
                  disabled={saving || (!isAdmin && !!currentUser?.storeId)}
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
                  <option value="STAFF">Nhân viên / Thu ngân (STAFF)</option>
                  {isAdmin && <option value="MANAGER">Quản lý chi nhánh (MANAGER)</option>}
                </select>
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
                    <label htmlFor="user-password">Mật khẩu ban đầu (tùy chọn)</label>
                    <input
                      id="user-password"
                      type="text"
                      value={form.password}
                      maxLength={64}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                      placeholder="Để trống → tự sinh / mặc định"
                      disabled={saving}
                    />
                  </div>
                  <label className="admin-checkbox" style={{ alignSelf: 'end', paddingBottom: 8 }}>
                    <input
                      type="checkbox"
                      checked={form.isCashier}
                      onChange={(e) => setForm({ ...form, isCashier: e.target.checked })}
                      disabled={saving}
                    />
                    Là nhân viên thu ngân (POS)
                  </label>
                </>
              )}

              {isAdmin && stores.length > 0 && (
                <div className="admin-field" style={{ gridColumn: '1 / -1' }}>
                  <label>Phân công nhiều chi nhánh (Admin)</label>
                  <div className="admin-actions" style={{ gap: 14, marginTop: 4 }}>
                    {stores.map((store) => (
                      <label className="admin-checkbox" key={store.id}>
                        <input
                          type="checkbox"
                          checked={form.branchIds.includes(store.id)}
                          onChange={() => toggleAssignedBranch(store.id)}
                          disabled={saving}
                        />
                        {store.name}
                        {form.branchId === store.id && (
                          <span className="admin-badge info" style={{ fontSize: 10 }}>
                            Chính
                          </span>
                        )}
                      </label>
                    ))}
                  </div>
                </div>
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
              <p className="admin-muted">
                Tích &quot;Quản lý nhân viên&quot; để đặt vai trò Quản lý. Nhân viên thường không có
                quyền Giá bán và Quản lý nhân viên.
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
            <div className="admin-card-head">
              <h2>Danh sách người dùng ({filteredUsers.length})</h2>
              <button
                type="button"
                className="admin-btn small"
                onClick={() => void load()}
                disabled={loading}
              >
                Làm mới
              </button>
            </div>

            <div className="inventory-filters">
              <input
                type="text"
                className="inventory-search"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="Tìm theo mã, họ tên, email hoặc SĐT..."
                aria-label="Tìm kiếm nhân viên"
              />
              {isAdmin && (
                <select
                  value={storeFilter}
                  onChange={(e) => setStoreFilter(e.target.value)}
                  aria-label="Lọc theo chi nhánh"
                >
                  <option value="">Tất cả chi nhánh</option>
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value as '' | UserRoleKey)}
                aria-label="Lọc theo vai trò"
              >
                <option value="">Tất cả vai trò</option>
                <option value="MANAGER">Quản lý (MANAGER)</option>
                <option value="STAFF">Nhân viên / Thu ngân (STAFF)</option>
              </select>
            </div>

            {loading ? (
              <div className="admin-empty">Đang tải danh sách...</div>
            ) : pagedUsers.length === 0 ? (
              <div className="admin-empty">Không có người dùng nào phù hợp.</div>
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
                    {pagedUsers.map((item) => {
                      const canManageRow =
                        isAdmin ||
                        (roleKeyOf(item.role) !== 'MANAGER' && item.id !== currentUser?.userId);
                      return (
                        <tr key={item.id}>
                          <td>
                            <strong>{item.code}</strong>
                          </td>
                          <td>
                            {item.name}{' '}
                            {item.isCashier && <span className="admin-badge info">Thu ngân</span>}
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
                                item.status === 'LOCKED' ? 'admin-badge danger' : 'admin-badge'
                              }
                            >
                              {item.status === 'LOCKED' ? 'Đã khoá' : 'Hoạt động'}
                            </span>
                          </td>
                          <td>
                            {canManageRow ? (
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
                                <button
                                  className="admin-btn small"
                                  type="button"
                                  onClick={() => void handleResetPassword(item)}
                                  disabled={busyId === item.id}
                                >
                                  {busyId === item.id ? 'Đang lưu...' : 'Đặt lại MK'}
                                </button>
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
                            ) : (
                              <span className="admin-muted">Chỉ Admin</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="inventory-pager">
              <span>
                Tổng {filteredUsers.length} nhân viên · Trang {safePage}/{totalPages}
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
        </>
      )}
    </AppLayout>
  );
};
