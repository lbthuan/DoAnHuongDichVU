import { Branch, User, UserRole } from '../../types';
import { MOCK_BRANCHES } from '../mockData';
import { clearToken, readToken, saveToken } from '../storage';
import { requestJson, setAuthToken } from './apiClient';
import { SERVICE_URLS, USE_MOCK } from './config';

export interface LoginInput {
  email: string;
  password: string;
}

export interface LoginResponse {
  accessToken: string;
  user: User;
  branches: Branch[];
}

export interface UserProfile extends User {
  phone: string;
  code?: string;
  joinedAt?: string;
  lastLoginAt?: string;
}

export interface UpdateProfileInput {
  name?: string;
  phone?: string;
  email?: string;
  password: string;
}

export interface ChangePasswordInput {
  email: string;
  newPassword: string;
  verificationCode: string;
}

/** Vai trò SOA của v1 (ADMIN/MANAGER/CASHIER/CUSTOMER) → vai trò UI Expo. */
export const mapRoleV1 = (role?: string | null): UserRole => {
  const text = String(role ?? '').toUpperCase();
  if (text === 'ADMIN') return 'ADMIN';
  if (text === 'MANAGER') return 'MANAGER';
  return 'STAFF';
};

interface V1User {
  userId?: string;
  id?: string;
  fullName?: string;
  name?: string;
  email: string;
  phone?: string;
  role?: string;
  storeId?: string | null;
  storeName?: string | null;
  branchId?: string | null;
  staffRole?: string | null;
  branchIds?: string[];
  permissions?: User['permissions'];
}

interface V1Profile {
  id?: string;
  userId?: string;
  name?: string;
  fullName?: string;
  email: string;
  phone?: string;
  role?: string;
  staffRole?: string | null;
  branchId?: string | null;
  storeId?: string | null;
  code?: string;
  joinedAt?: string;
  lastLoginAt?: string;
}

interface V1Store {
  id?: string;
  storeId?: string;
  name: string;
  address?: string;
  isMainBranch?: boolean;
}

interface V1LoginResponse {
  accessToken: string;
  refreshToken?: string;
  sessionId?: string;
  user: V1User;
}

/** Map user v1 về type User của Expo. */
export const mapUserV1 = (raw: V1User): User => {
  const branchId = raw.storeId ?? raw.branchId ?? undefined;
  return {
    id: raw.userId ?? raw.id ?? '',
    name: raw.fullName ?? raw.name ?? '',
    email: raw.email,
    role: mapRoleV1(raw.role),
    ...(raw.staffRole !== undefined ? { staffRole: raw.staffRole } : {}),
    ...(branchId ? { branchId } : {}),
    ...(Array.isArray(raw.branchIds) ? { branchIds: raw.branchIds } : {}),
    ...(raw.permissions ? { permissions: raw.permissions } : {}),
  };
};

export const mapProfileV1 = (raw: V1Profile): UserProfile => {
  const base = mapUserV1({
    userId: raw.userId ?? raw.id,
    fullName: raw.fullName ?? raw.name,
    email: raw.email,
    phone: raw.phone,
    role: raw.role,
    storeId: raw.storeId ?? raw.branchId,
    staffRole: raw.staffRole,
  });
  return {
    ...base,
    phone: raw.phone ?? '',
    ...(raw.code ? { code: raw.code } : {}),
    ...(raw.joinedAt ? { joinedAt: raw.joinedAt } : {}),
    ...(raw.lastLoginAt ? { lastLoginAt: raw.lastLoginAt } : {}),
  };
};

/** Map store v1 về type Branch của Expo (storeId → id). */
export const mapBranchV1 = (raw: V1Store): Branch => ({
  id: raw.storeId ?? raw.id ?? '',
  name: raw.name,
  address: raw.address ?? '',
  isMainBranch: !!raw.isMainBranch,
});

const MOCK_USERS: Record<string, User> = {
  'admin@storeops.vn': {
    id: 'u1',
    name: 'Quản lý Nguyễn',
    email: 'admin@storeops.vn',
    role: 'ADMIN',
    branchId: 'b1',
  },
  'manager@storeops.vn': {
    id: 'u2',
    name: 'Nguyễn Minh Anh',
    email: 'manager@storeops.vn',
    role: 'MANAGER',
    branchId: 'b1',
  },
};

let mockCurrentUser: User = MOCK_USERS['admin@storeops.vn'];

export const authService = {
  async login(input: LoginInput): Promise<LoginResponse> {
    if (USE_MOCK) {
      const normalized = input.email.trim().toLowerCase();
      const user = MOCK_USERS[normalized] ?? {
        id: 'u-demo',
        name: 'Quản lý Nguyễn',
        email: input.email.trim(),
        role: normalized.includes('admin')
          ? ('ADMIN' as const)
          : normalized.includes('manager')
            ? ('MANAGER' as const)
            : ('STAFF' as const),
        branchId: 'b1',
      };
      mockCurrentUser = {
        ...user,
        staffRole:
          user.role === 'ADMIN' ? null : user.role === 'MANAGER' ? 'Quản lý' : 'Nhân viên',
      };
      const token = `mock-jwt-${user.id}`;
      setAuthToken(token);
      return {
        accessToken: token,
        user: mockCurrentUser,
        branches: MOCK_BRANCHES,
      };
    }

    const { data } = await requestJson<V1LoginResponse>(SERVICE_URLS.AUTH, '/api/v1/auth/login', {
      method: 'POST',
      body: input,
    });
    setAuthToken(data.accessToken);
    await saveToken(data.accessToken);

    const user = mapUserV1(data.user);
    let branches: Branch[] = [];
    try {
      branches = await authService.getBranches();
    } catch {
      // Không chặn đăng nhập nếu danh sách chi nhánh lỗi tạm thời.
      const storeId = data.user.storeId ?? data.user.branchId;
      if (storeId) {
        branches = [
          { id: storeId, name: data.user.storeName ?? storeId, address: '' },
        ];
      }
    }
    return { accessToken: data.accessToken, user, branches };
  },

  async restoreSession(): Promise<{ user: User; branches: Branch[] } | null> {
    if (USE_MOCK) return null;
    const token = await readToken();
    if (!token) return null;
    setAuthToken(token);
    try {
      const [user, branches] = await Promise.all([authService.getMe(), authService.getBranches()]);
      return { user, branches };
    } catch {
      setAuthToken(null);
      await clearToken();
      return null;
    }
  },

  async getMe(): Promise<User> {
    if (USE_MOCK) {
      return mockCurrentUser;
    }
    const { data } = await requestJson<V1User>(SERVICE_URLS.AUTH, '/api/v1/auth/me');
    return mapUserV1(data);
  },

  async recordActivity(): Promise<void> {
    if (USE_MOCK) return;
    await requestJson<{ lastActiveAt: string }>(SERVICE_URLS.AUTH, '/api/v1/auth/heartbeat', {
      method: 'POST',
    });
  },

  async getProfile(): Promise<UserProfile> {
    if (USE_MOCK) {
      const user = mockCurrentUser;
      return {
        ...user,
        phone: '090 123 4567',
        code: 'NV001',
        joinedAt: '2024-03-01T08:00:00.000Z',
        lastLoginAt: new Date().toISOString(),
      };
    }
    const { data } = await requestJson<V1Profile>(SERVICE_URLS.AUTH, '/api/v1/auth/profile');
    return mapProfileV1(data);
  },

  async updateProfile(
    input: UpdateProfileInput
  ): Promise<{ user: UserProfile; message?: string }> {
    if (USE_MOCK) {
      if (!input.password.trim()) {
        throw new Error('Vui lòng nhập đúng mật khẩu hiện tại để lưu thay đổi.');
      }
      const { password: _password, ...changes } = input;
      const profile = await authService.getProfile();
      return {
        user: { ...profile, ...changes },
        message: 'Đã cập nhật thông tin cá nhân',
      };
    }
    const { data, message } = await requestJson<V1Profile>(
      SERVICE_URLS.AUTH,
      '/api/v1/auth/profile',
      { method: 'PATCH', body: input }
    );
    return { user: mapProfileV1(data), message };
  },

  async changePassword(input: ChangePasswordInput): Promise<{ message?: string }> {
    if (USE_MOCK) {
      if (input.email.trim().toLowerCase() !== mockCurrentUser.email.toLowerCase()) {
        throw new Error('Không đúng email, vui lòng nhập lại.');
      }
      if (input.newPassword.length < 6) {
        throw new Error('Mật khẩu mới phải có ít nhất 6 ký tự.');
      }
      return { message: 'Đã đổi mật khẩu đăng nhập' };
    }
    const { message } = await requestJson<unknown>(
      SERVICE_URLS.AUTH,
      '/api/v1/auth/change-password',
      { method: 'POST', body: input }
    );
    return { message };
  },

  async requestPasswordChangeCode(email: string): Promise<{ message?: string }> {
    if (USE_MOCK) {
      if (email.trim().toLowerCase() !== mockCurrentUser.email.toLowerCase()) {
        throw new Error('Không đúng email, vui lòng nhập lại.');
      }
      return { message: 'Mã xác minh mẫu đã gửi tới email tài khoản.' };
    }
    const { message } = await requestJson<unknown>(
      SERVICE_URLS.AUTH,
      '/api/v1/auth/change-password/code',
      { method: 'POST', body: { email } }
    );
    return { message };
  },

  async requestForgotPasswordCode(email: string): Promise<{ message?: string }> {
    if (USE_MOCK) {
      return { message: 'Mã xác minh mẫu đã gửi tới email.' };
    }
    const { message } = await requestJson<unknown>(
      SERVICE_URLS.AUTH,
      '/api/v1/auth/forgot-password/code',
      { method: 'POST', body: { email } }
    );
    return { message };
  },

  async resetForgotPassword(input: {
    email: string;
    verificationCode: string;
    newPassword: string;
  }): Promise<{ message?: string }> {
    if (USE_MOCK) {
      if (input.newPassword.length < 6) {
        throw new Error('Mật khẩu mới phải có ít nhất 6 ký tự.');
      }
      return { message: 'Đặt lại mật khẩu thành công. Vui lòng đăng nhập.' };
    }
    const { message } = await requestJson<unknown>(
      SERVICE_URLS.AUTH,
      '/api/v1/auth/forgot-password',
      { method: 'POST', body: input }
    );
    return { message };
  },

  async getBranches(): Promise<Branch[]> {
    if (USE_MOCK) {
      return MOCK_BRANCHES;
    }
    const { data } = await requestJson<V1Store[]>(SERVICE_URLS.AUTH, '/api/v1/stores');
    return data.map(mapBranchV1);
  },

  /** Toàn bộ chi nhánh (chỉ tên/địa chỉ) — dùng cho bộ chọn chi nhánh nhận khi chuyển hàng. */
  async getAllBranches(): Promise<Branch[]> {
    if (USE_MOCK) {
      return MOCK_BRANCHES;
    }
    const { data } = await requestJson<V1Store[]>(SERVICE_URLS.AUTH, '/api/v1/stores', {
      params: { all: 'true' },
    });
    return data.map(mapBranchV1);
  },

  logout() {
    if (!USE_MOCK) {
      // Best-effort: không chặn việc xoá token local nếu mất mạng.
      void requestJson<unknown>(SERVICE_URLS.AUTH, '/api/v1/auth/logout', {
        method: 'POST',
        skipAuthRedirect: true,
      }).catch(() => {});
    }
    setAuthToken(null);
    void clearToken();
  },
};
