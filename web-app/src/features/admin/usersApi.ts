import { requestV1 } from '../../services/apiClient';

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
  lockReason?: string;
  permissions: UserPermissions;
}

export interface UserCreateInput {
  name: string;
  email: string;
  phone: string;
  citizenId?: string;
  branchId: string;
  password?: string;
  role?: UserRoleKey;
  isCashier?: boolean;
}

export interface UserUpdateInput {
  name: string;
  email: string;
  phone: string;
}

export const listUsers = async (storeId?: string): Promise<UserItem[]> => {
  const qs = storeId ? `?storeId=${encodeURIComponent(storeId)}` : '';
  const res = await requestV1<UserItem[]>(`/api/v1/users${qs}`);
  return res.data ?? [];
};

export const createUser = async (input: UserCreateInput): Promise<UserItem> => {
  const res = await requestV1<UserItem>('/api/v1/users', { method: 'POST', body: input });
  return res.data;
};

export const updateUser = async (id: string, input: UserUpdateInput): Promise<UserItem> => {
  const res = await requestV1<UserItem>(`/api/v1/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  });
  return res.data;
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
  id: string;
  temporaryPassword: string;
}

export const resetUserPassword = async (id: string): Promise<ResetPasswordResult> => {
  const res = await requestV1<ResetPasswordResult>(
    `/api/v1/users/${encodeURIComponent(id)}/reset-password`,
    { method: 'POST' }
  );
  return res.data;
};

export const deleteUser = async (id: string): Promise<void> => {
  await requestV1(`/api/v1/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
};
