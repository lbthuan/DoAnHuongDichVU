import { ApiClientError, requestV1 } from '../../services/apiClient';

export type UserRoleKey = 'MANAGER' | 'STAFF';

export interface UserPermissions {
  orders: boolean;
  products: boolean;
  pricing: boolean;
  import: boolean;
  inventory: boolean;
  revenue: boolean;
  staff: boolean;
}

export const PERMISSION_KEYS: Array<{ key: keyof UserPermissions; label: string }> = [
  { key: 'orders', label: 'Đơn hàng & thanh toán' },
  { key: 'products', label: 'Sản phẩm' },
  { key: 'pricing', label: 'Giá bán' },
  { key: 'import', label: 'Nhập kho' },
  { key: 'inventory', label: 'Kho hàng' },
  { key: 'revenue', label: 'Doanh thu' },
  { key: 'staff', label: 'Quản lý nhân viên' },
];

export const DEFAULT_PERMISSIONS_BY_ROLE: Record<UserRoleKey, UserPermissions> = {
  MANAGER: {
    orders: true,
    products: true,
    pricing: false,
    import: true,
    inventory: true,
    revenue: true,
    staff: true,
  },
  STAFF: {
    orders: true,
    products: true,
    pricing: false,
    import: true,
    inventory: true,
    revenue: true,
    staff: false,
  },
};

export interface UserItem {
  id: string;
  branchId: string;
  branchIds: string[];
  code: string;
  name: string;
  phone?: string;
  email: string;
  role: string;
  status: string;
  isCashier: boolean;
  isActive?: boolean;
  lastLoginAt?: string | null;
  lastActiveAt?: string | null;
  lastActivePosAt?: string | null;
  loginAt?: string | null;
  lockReason?: string;
  permissions: UserPermissions;
}

export interface OnDutyStaffItem {
  id?: string;
  userId?: string;
  code?: string;
  name?: string;
  fullName?: string;
  phone?: string;
  email?: string;
  role?: string;
  branchId?: string;
  storeId?: string;
  branchName?: string;
  isCashier?: boolean;
  loginAt?: string | null;
  lastLoginAt?: string | null;
  lastActiveAt?: string | null;
  lastActivePosAt?: string | null;
}

export interface UserCreateInput {
  name: string;
  email: string;
  phone: string;
  citizenId?: string;
  branchId: string;
  branchIds?: string[];
  password?: string;
  role?: UserRoleKey;
  isCashier?: boolean;
}

export interface UserUpdateInput {
  name: string;
  email: string;
  phone: string;
  branchId?: string;
  branchIds?: string[];
  role?: UserRoleKey;
}

export const listUsers = async (storeId?: string): Promise<UserItem[]> => {
  const qs = storeId ? `?storeId=${encodeURIComponent(storeId)}` : '';
  const res = await requestV1<UserItem[]>(`/api/v1/users${qs}`);
  return res.data ?? [];
};

/**
 * Lấy danh sách nhân viên đang trong ca (UC-17, UC-18):
 * Ưu tiên GET /api/v1/stores/:storeId/staff/on-duty (theo đặc tả Phần 1);
 * nếu backend hiện tại chưa mở đường dẫn lồng storeId (trả 404/405), tự fallback sang GET /api/v1/staff/on-duty?storeId=...
 */
export const listOnDutyStaff = async (storeId?: string): Promise<OnDutyStaffItem[]> => {
  if (storeId) {
    try {
      const res = await requestV1<OnDutyStaffItem[]>(
        `/api/v1/stores/${encodeURIComponent(storeId)}/staff/on-duty`
      );
      return res.data ?? [];
    } catch (err) {
      if (!(err instanceof ApiClientError) || (err.status !== 404 && err.status !== 405)) {
        throw err;
      }
    }
  }
  const qs = storeId ? `?storeId=${encodeURIComponent(storeId)}` : '';
  const res = await requestV1<OnDutyStaffItem[]>(`/api/v1/staff/on-duty${qs}`);
  return res.data ?? [];
};

export const createUser = async (input: UserCreateInput): Promise<UserItem> => {
  const res = await requestV1<UserItem>('/api/v1/users', { method: 'POST', body: input });
  return res.data;
};

/**
 * Cập nhật thông tin user (bao gồm branchId / branchIds / role).
 * Tương thích cả PATCH /api/v1/users/:id (hiện tại) và PUT /api/v1/users/:id (nếu Phần 1 bổ sung).
 */
export const updateUser = async (id: string, input: UserUpdateInput): Promise<UserItem> => {
  const url = `/api/v1/users/${encodeURIComponent(id)}`;
  try {
    const res = await requestV1<UserItem>(url, {
      method: 'PATCH',
      body: input,
    });
    return res.data;
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 405) {
      const res = await requestV1<UserItem>(url, {
        method: 'PUT',
        body: input,
      });
      return res.data;
    }
    throw err;
  }
};

export const updateUserPermissions = async (
  id: string,
  role: UserRoleKey,
  permissions: UserPermissions
): Promise<void> => {
  await requestV1(`/api/v1/users/${encodeURIComponent(id)}/permissions`, {
    method: 'PATCH',
    body: { role, permissions },
  });
};

export const lockUser = async (id: string, lockReason: string): Promise<void> => {
  await requestV1(`/api/v1/users/${encodeURIComponent(id)}/lock`, {
    method: 'POST',
    body: { lockReason },
  });
};

export const unlockUser = async (id: string): Promise<void> => {
  await requestV1(`/api/v1/users/${encodeURIComponent(id)}/unlock`, {
    method: 'POST',
  });
};

export interface ResetPasswordResult {
  id?: string;
  temporaryPassword?: string;
}

export const resetUserPassword = async (
  id: string
): Promise<{ data: ResetPasswordResult | null; message?: string }> => {
  const res = await requestV1<ResetPasswordResult | null>(
    `/api/v1/users/${encodeURIComponent(id)}/reset-password`,
    { method: 'POST' }
  );
  return { data: res.data ?? null, message: res.message };
};

export const deleteUser = async (id: string): Promise<void> => {
  await requestV1(`/api/v1/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
};
