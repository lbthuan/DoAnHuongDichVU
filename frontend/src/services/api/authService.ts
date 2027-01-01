import { Branch, User } from '../../types';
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
          ? 'ADMIN'
          : normalized.includes('manager')
            ? 'MANAGER'
            : 'STAFF',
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

    const { data } = await requestJson<LoginResponse>(SERVICE_URLS.AUTH, '/api/auth/login', {
      method: 'POST',
      body: input,
    });
    setAuthToken(data.accessToken);
    await saveToken(data.accessToken);
    return data;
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
    const { data } = await requestJson<User>(SERVICE_URLS.AUTH, '/api/auth/me');
    return data;
  },

  async recordActivity(): Promise<void> {
    if (USE_MOCK) return;
    await requestJson<{ recorded: boolean }>(SERVICE_URLS.AUTH, '/api/auth/activity', {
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
    const { data } = await requestJson<UserProfile>(SERVICE_URLS.AUTH, '/api/auth/profile');
    return data;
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
    const { data, message } = await requestJson<UserProfile>(
      SERVICE_URLS.AUTH,
      '/api/auth/profile',
      { method: 'PATCH', body: input }
    );
    return { user: data, message };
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
      '/api/auth/change-password',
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
      '/api/auth/change-password/code',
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
      '/api/auth/forgot-password/code',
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
      '/api/auth/forgot-password',
      { method: 'POST', body: input }
    );
    return { message };
  },

  async getBranches(): Promise<Branch[]> {
    if (USE_MOCK) {
      return MOCK_BRANCHES;
    }
    const { data } = await requestJson<Branch[]>(SERVICE_URLS.AUTH, '/api/branches');
    return data;
  },

  /** Toàn bộ chi nhánh (chỉ tên/địa chỉ) — dùng cho bộ chọn chi nhánh nhận khi chuyển hàng. */
  async getAllBranches(): Promise<Branch[]> {
    if (USE_MOCK) {
      return MOCK_BRANCHES;
    }
    const { data } = await requestJson<Branch[]>(SERVICE_URLS.AUTH, '/api/branches', {
      params: { all: 'true' },
    });
    return data;
  },

  logout() {
    setAuthToken(null);
    void clearToken();
  },
};
