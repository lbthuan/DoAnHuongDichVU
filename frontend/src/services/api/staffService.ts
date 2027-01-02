import { Staff, StaffPermissions } from '../../types';
import { MOCK_STAFF } from '../mockData';
import { requestJson } from './apiClient';
import { SERVICE_URLS, USE_MOCK } from './config';

export interface CreateStaffInput {
  branchId: string;
  branchIds: string[];
  name: string;
  phone: string;
  citizenId?: string;
  email: string;
  password?: string;
  role: string;
  permissions: StaffPermissions;
  isCashier: boolean;
}

/** Map user v1 (mapStaff) về type Staff của Expo; bù các trường optional còn thiếu. */
export const mapStaffV1 = (raw: Partial<Staff> & { id: string; branchId: string }): Staff => ({
  id: raw.id,
  branchId: raw.branchId,
  branchIds: raw.branchIds ?? [raw.branchId],
  code: raw.code ?? '',
  name: raw.name ?? '',
  phone: raw.phone ?? '',
  email: raw.email ?? '',
  role: raw.role ?? 'Nhân viên',
  status: raw.status ?? 'ACTIVE',
  isCashier: !!raw.isCashier,
  ...(raw.lastActiveAt ? { lastActiveAt: raw.lastActiveAt } : {}),
  isActive: !!raw.isActive,
  ...(raw.joinedAt ? { joinedAt: raw.joinedAt } : {}),
  ...(raw.lastLoginAt ? { lastLoginAt: raw.lastLoginAt } : {}),
  ...(raw.permissions ? { permissions: raw.permissions } : {}),
  ...(raw.lockReason ? { lockReason: raw.lockReason } : {}),
});

export const staffService = {
  async getStaff(branchId?: string): Promise<Staff[]> {
    if (USE_MOCK) {
      return branchId
        ? MOCK_STAFF.filter((member) => member.branchId === branchId)
        : MOCK_STAFF;
    }

    const { data } = await requestJson<Staff[]>(SERVICE_URLS.STAFF, '/api/v1/users', {
      params: { storeId: branchId },
    });
    return data.map(mapStaffV1);
  },

  async createStaff(input: CreateStaffInput): Promise<{ staff: Staff; message?: string }> {
    if (USE_MOCK) {
      const created: Staff = {
        id: `st-mock-${Date.now()}`,
        code: `NV${Math.floor(100 + Math.random() * 900)}`,
        branchId: input.branchId,
        branchIds: input.branchIds,
        name: input.name,
        phone: input.phone,
        email: input.email,
        role: input.role,
        permissions: input.permissions,
        status: 'ACTIVE',
        isCashier: input.isCashier,
        isActive: false,
        joinedAt: new Date().toISOString(),
      };
      return {
        staff: created,
        message: input.password?.trim()
          ? `Đã tạo tài khoản cho ${created.name}; thông tin đăng nhập sẽ được gửi qua email.`
          : `Đã tạo tài khoản cho ${created.name}; hệ thống sẽ gửi mật khẩu tạm qua email.`,
      };
    }

    const { data, message } = await requestJson<Staff>(SERVICE_URLS.STAFF, '/api/v1/users', {
      method: 'POST',
      body: input,
    });
    return { staff: mapStaffV1(data), message };
  },

  async updateStaff(
    staffId: string,
    patch: Partial<Pick<Staff, 'phone' | 'email' | 'name' | 'branchId' | 'branchIds'>>
  ): Promise<{ staff?: Staff; message?: string }> {
    if (USE_MOCK) {
      return { message: 'Đã cập nhật thông tin nhân viên' };
    }

    const { data, message } = await requestJson<Staff>(
      SERVICE_URLS.STAFF,
      `/api/v1/users/${encodeURIComponent(staffId)}`,
      {
        method: 'PATCH',
        body: patch,
      }
    );
    return { staff: mapStaffV1(data), message };
  },

  async updatePermissions(
    staffId: string,
    payload: { role: string; permissions: StaffPermissions }
  ): Promise<{ staff?: Staff; message?: string }> {
    if (USE_MOCK) {
      return { message: 'Đã lưu phân quyền nhân viên' };
    }

    const { data, message } = await requestJson<Staff>(
      SERVICE_URLS.STAFF,
      `/api/v1/users/${encodeURIComponent(staffId)}/permissions`,
      {
        method: 'PATCH',
        body: payload,
      }
    );
    return { staff: mapStaffV1(data), message };
  },

  async lockStaff(staffId: string, lockReason?: string): Promise<{ message?: string }> {
    if (USE_MOCK) {
      return { message: 'Đã khoá tài khoản nhân viên' };
    }

    const { message } = await requestJson<unknown>(
      SERVICE_URLS.STAFF,
      `/api/v1/users/${encodeURIComponent(staffId)}/lock`,
      {
        method: 'POST',
        body: { lockReason },
      }
    );
    return { message };
  },

  async unlockStaff(staffId: string): Promise<{ message?: string }> {
    if (USE_MOCK) {
      return { message: 'Đã mở khoá tài khoản nhân viên' };
    }

    const { message } = await requestJson<unknown>(
      SERVICE_URLS.STAFF,
      `/api/v1/users/${encodeURIComponent(staffId)}/unlock`,
      { method: 'POST' }
    );
    return { message };
  },

  async resetPassword(staffId: string): Promise<{ message?: string }> {
    if (USE_MOCK) {
      return { message: 'Đã gửi email đặt lại mật khẩu' };
    }

    const { message } = await requestJson<unknown>(
      SERVICE_URLS.STAFF,
      `/api/v1/users/${encodeURIComponent(staffId)}/reset-password`,
      { method: 'POST' }
    );
    return { message };
  },

  async deleteStaff(staffId: string): Promise<{ message?: string }> {
    if (USE_MOCK) {
      return { message: 'Đã xoá nhân viên khỏi hệ thống' };
    }

    const { message } = await requestJson<unknown>(
      SERVICE_URLS.STAFF,
      `/api/v1/users/${encodeURIComponent(staffId)}`,
      { method: 'DELETE' }
    );
    return { message };
  },
};
