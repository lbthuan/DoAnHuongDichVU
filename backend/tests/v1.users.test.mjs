import assert from 'node:assert/strict';
import test from 'node:test';
import { createRouter } from '../src/http/router.mjs';
import * as staffService from '../src/services/staff.service.mjs';
import { verifyPassword } from '../src/utils/password.mjs';
import { config } from '../src/config.mjs';
import { registerUsersV1Routes } from '../src/v1/users.v1.routes.mjs';

const ADMIN = { role: 'ADMIN', staffId: null, name: 'Admin' };
const MANAGER_B1 = {
  role: 'MANAGER',
  staffRole: 'Quản lý',
  staffId: 'st-b1',
  branchId: 'b1',
  branchIds: ['b1'],
  name: 'Quản lý B1',
};
const MANAGER_B2 = {
  role: 'MANAGER',
  staffRole: 'Quản lý',
  staffId: 'st-b2',
  branchId: 'b2',
  branchIds: ['b2'],
  name: 'Quản lý B2',
};

const createDb = () => {
  const branches = [
    { id: 'b1', name: 'Chi nhánh 1', address: 'Địa chỉ 1' },
    { id: 'b2', name: 'Chi nhánh 2', address: 'Địa chỉ 2' },
  ];
  const rows = [
    {
      id: 's1',
      branch_id: 'b1',
      code: 'NV001',
      name: 'An',
      phone: '0900000001',
      email: 'an@cuahang.vn',
      role: 'Nhân viên',
      status: 'ACTIVE',
      is_cashier: 0,
      last_active_at: null,
      lock_reason: null,
      deleted_at: null,
    },
    {
      id: 's2',
      branch_id: 'b2',
      code: 'NV001',
      name: 'Bình',
      phone: '0900000002',
      email: 'binh@cuahang.vn',
      role: 'Nhân viên',
      status: 'ACTIVE',
      is_cashier: 0,
      last_active_at: null,
      lock_reason: null,
      deleted_at: null,
    },
  ];
  const assignments = new Map([
    ['s1', ['b1']],
    ['s2', ['b2']],
  ]);
  const accounts = [
    {
      user_id: 'u1',
      staff_id: 's1',
      name: 'An',
      email: 'an@cuahang.vn',
      password_hash: 'old-hash',
      role: 'STAFF',
      branch_id: 'b1',
    },
  ];

  return {
    rows,
    accounts,
    async get(sql, ...params) {
      if (sql.includes('FROM staff WHERE id = ?')) {
        return rows.find((row) => row.id === params[0]) ?? null;
      }
      if (sql.includes('FROM accounts WHERE staff_id = ?')) {
        return accounts.find((account) => account.staff_id === params[0]) ?? null;
      }
      if (sql.includes('FROM branches WHERE id = ?')) {
        return branches.find((branch) => branch.id === params[0]) ?? null;
      }
      if (sql.includes('lower(email) = lower(?)')) {
        const email = String(params[0]).toLowerCase();
        const exceptId = sql.includes('id <> ?') ? params[1] : null;
        const found = rows.find(
          (row) =>
            row.email.toLowerCase() === email &&
            !row.deleted_at &&
            (!exceptId || row.id !== exceptId)
        );
        return found ? { id: found.id } : null;
      }
      return null;
    },
    async all(sql, ...params) {
      if (sql.includes('FROM staff_permissions')) return [];
      if (sql.includes('FROM staff_branch_assignments WHERE staff_id = ?')) {
        return (assignments.get(params[0]) ?? []).map((branchId) => ({
          branch_id: branchId,
        }));
      }
      if (sql.includes('FROM staff s')) {
        return rows
          .filter(
            (row) =>
              !row.deleted_at && (assignments.get(row.id) ?? []).includes(params[0])
          )
          .sort((a, b) => a.code.localeCompare(b.code));
      }
      if (sql.includes('FROM staff WHERE deleted_at IS NULL')) {
        return rows
          .filter((row) => !row.deleted_at)
          .sort((a, b) => a.code.localeCompare(b.code));
      }
      return [];
    },
    async run(sql, ...params) {
      if (sql.startsWith('UPDATE staff SET')) {
        const columns = [...sql.matchAll(/(\w+)\s*=\s*\?/g)].map((m) => m[1]);
        const id = params[params.length - 1];
        const row = rows.find((item) => item.id === id);
        if (!row) return { changes: 0 };
        columns.forEach((column, index) => {
          row[column] = params[index] ?? null;
        });
        return { changes: 1 };
      }
      if (sql.startsWith('UPDATE accounts SET')) {
        const columns = [...sql.matchAll(/(\w+)\s*=\s*\?/g)].map((m) => m[1]);
        const userId = params[params.length - 1];
        const row = accounts.find((item) => item.user_id === userId);
        if (!row) return { changes: 0 };
        columns.forEach((column, index) => {
          row[column] = params[index] ?? null;
        });
        return { changes: 1 };
      }
      return { changes: 0 };
    },
  };
};

test('GĐ3: route /api/v1/users đăng ký đủ 9 route với quyền staff', () => {
  const router = createRouter();
  registerUsersV1Routes(router);
  const list = router.list();

  for (const expected of [
    'GET /api/v1/users',
    'GET /api/v1/users/:id',
    'POST /api/v1/users',
    'PATCH /api/v1/users/:id',
    'PATCH /api/v1/users/:id/permissions',
    'POST /api/v1/users/:id/lock',
    'POST /api/v1/users/:id/unlock',
    'POST /api/v1/users/:id/reset-password',
    'DELETE /api/v1/users/:id',
  ]) {
    assert.ok(list.includes(expected), `thiếu route ${expected}`);
  }

  for (const [method, path] of [
    ['GET', '/api/v1/users'],
    ['GET', '/api/v1/users/s1'],
    ['POST', '/api/v1/users'],
    ['PATCH', '/api/v1/users/s1'],
    ['PATCH', '/api/v1/users/s1/permissions'],
    ['POST', '/api/v1/users/s1/lock'],
    ['POST', '/api/v1/users/s1/unlock'],
    ['POST', '/api/v1/users/s1/reset-password'],
    ['DELETE', '/api/v1/users/s1'],
  ]) {
    const matched = router.match(method, path);
    assert.equal(matched.route.permission, 'staff');
    assert.equal(matched.route.roles, null);
  }
});

test('GĐ3: chi tiết user — Admin hoặc chi nhánh mình xem được, khác chi nhánh 403, thiếu 404', async () => {
  const db = createDb();

  const byAdmin = await staffService.getById(db, ADMIN, 's2');
  assert.equal(byAdmin.data.id, 's2');
  assert.equal(byAdmin.data.permissions.staff, false);
  assert.equal(byAdmin.data.citizenId, undefined);

  const byManager = await staffService.getById(db, MANAGER_B1, 's1');
  assert.equal(byManager.data.id, 's1');

  await assert.rejects(
    () => staffService.getById(db, MANAGER_B1, 's2'),
    (err) => err.status === 403
  );
  await assert.rejects(
    () => staffService.getById(db, ADMIN, 'khong-co'),
    (err) => err.status === 404
  );
});

test('GĐ3: danh sách user — Manager chỉ thấy chi nhánh mình, chi nhánh khác 403', async () => {
  const db = createDb();

  const admin = await staffService.list(db, ADMIN, {});
  assert.deepEqual(admin.data.map((member) => member.id), ['s1', 's2']);

  const manager = await staffService.list(db, MANAGER_B1, {});
  assert.deepEqual(manager.data.map((member) => member.id), ['s1']);

  await assert.rejects(
    () => staffService.list(db, MANAGER_B1, { branchId: 'b2' }),
    (err) => err.status === 403
  );
});

test('GĐ3: tạo user trùng email 409; Manager không tạo được tài khoản Quản lý (403)', async () => {
  const db = createDb();

  await assert.rejects(
    () =>
      staffService.create(db, ADMIN, {
        name: 'An mới',
        email: 'an@cuahang.vn',
        phone: '0900000009',
        branchId: 'b1',
      }),
    (err) => err.status === 409 && err.code === 'EMAIL_ALREADY_EXISTS'
  );

  await assert.rejects(
    () =>
      staffService.create(db, MANAGER_B1, {
        name: 'Quản lý mới',
        email: 'moi@cuahang.vn',
        phone: '0900000008',
        branchId: 'b1',
        role: 'Quản lý',
      }),
    (err) => err.status === 403
  );
});

test('GĐ3b: đổi quyền user — Manager bị 403, Admin thiếu vai trò 400, thiếu nhân viên 404', async () => {
  const db = createDb();

  await assert.rejects(
    () =>
      staffService.updatePermissions(db, MANAGER_B1, 's1', {
        role: 'Quản lý',
        permissions: { staff: true },
      }),
    (err) => err.status === 403
  );
  await assert.rejects(
    () => staffService.updatePermissions(db, ADMIN, 's1', {}),
    (err) => err.status === 400 && Boolean(err.fields?.role)
  );
  await assert.rejects(
    () =>
      staffService.updatePermissions(db, ADMIN, 'khong-co', {
        role: 'Nhân viên',
        permissions: {},
      }),
    (err) => err.status === 404
  );
});

test('GĐ3: đặt lại mật khẩu — trả mật khẩu tạm một lần, lưu bản băm, không dùng mật khẩu cố định', async () => {
  const db = createDb();
  // Test này kiểm tra nhánh chưa cấu hình SMTP (trả mật khẩu tạm trong phản hồi).
  // Tạm tắt SMTP để test không phụ thuộc backend/.env (có thể đang cấu hình Gmail thật).
  const savedEmail = { ...config.email };
  config.email.host = '';
  config.email.user = '';
  config.email.password = '';
  config.email.from = '';
  try {
  const result = await staffService.resetPassword(db, MANAGER_B1, 's1');
  const tempPassword = result.data.temporaryPassword;
  assert.equal(result.data.id, 's1');
  assert.equal(typeof tempPassword, 'string');
  assert.equal(tempPassword.length, 8);
  assert.match(tempPassword, /^[A-Za-z2-9]{8}$/);
  assert.notEqual(tempPassword, '123456');
  assert.match(result.message, new RegExp(tempPassword));

  const account = db.accounts.find((item) => item.staff_id === 's1');
  assert.notEqual(account.password_hash, 'old-hash');
  assert.notEqual(account.password_hash, tempPassword);
  assert.ok(verifyPassword(account.password_hash, tempPassword));

  // Gọi lần nữa sinh mật khẩu khác, mật khẩu cũ không còn dùng được.
  const again = await staffService.resetPassword(db, ADMIN, 's1');
  assert.notEqual(again.data.temporaryPassword, tempPassword);
  assert.ok(verifyPassword(account.password_hash, again.data.temporaryPassword));
  assert.equal(verifyPassword(account.password_hash, tempPassword), false);

  await assert.rejects(
    () => staffService.resetPassword(db, MANAGER_B2, 's1'),
    (err) => err.status === 403
  );
  await assert.rejects(
    () => staffService.resetPassword(db, ADMIN, 'khong-co'),
    (err) => err.status === 404
  );  } finally {
    Object.assign(config.email, savedEmail);
  }
});

test('GĐ3: khoá / mở khoá user — Manager chi nhánh mình được, chi nhánh khác 403', async () => {
  const db = createDb();

  const locked = await staffService.lock(db, MANAGER_B1, 's1', { lockReason: 'Nghỉ phép' });
  assert.equal(locked.data.status, 'LOCKED');
  assert.equal(locked.data.lockReason, 'Nghỉ phép');

  const unlocked = await staffService.unlock(db, MANAGER_B1, 's1');
  assert.equal(unlocked.data.status, 'ACTIVE');
  assert.equal(unlocked.data.lockReason, undefined);

  await assert.rejects(
    () => staffService.lock(db, MANAGER_B2, 's1', { lockReason: 'Thử' }),
    (err) => err.status === 403
  );
  await assert.rejects(
    () => staffService.unlock(db, MANAGER_B2, 's1'),
    (err) => err.status === 403
  );
  await assert.rejects(
    () => staffService.lock(db, ADMIN, 'khong-co', {}),
    (err) => err.status === 404
  );
});
