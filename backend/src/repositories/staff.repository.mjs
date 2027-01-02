/**
 * Repository nhân viên + tài khoản. Nhân viên bị xoá mềm (deleted_at) để giữ
 * tên trên đơn cũ; tài khoản đăng nhập bị xoá hẳn khi nhân viên bị xoá.
 */
import { PERMISSION_KEYS, mapStaff } from '../db/rows.mjs';

const permissionsOf = async (db, staffIds) => {
  if (staffIds.length === 0) return new Map();
  const placeholders = staffIds.map(() => '?').join(', ');
  const rows = await db.all(
    `SELECT staff_id, permission, enabled FROM staff_permissions
     WHERE staff_id IN (${placeholders})`,
    ...staffIds
  );

  const byStaff = new Map();
  for (const id of staffIds) {
    const permissions = Object.fromEntries(PERMISSION_KEYS.map((key) => [key, false]));
    byStaff.set(id, permissions);
  }
  for (const row of rows) {
    const permissions = byStaff.get(row.staff_id);
    if (permissions) permissions[row.permission] = !!row.enabled;
  }
  return byStaff;
};

export const getStaffPermissions = async (db, staffId) =>
  (await permissionsOf(db, [staffId])).get(staffId) ?? null;

export const getStaffBranchIds = async (db, staffId) =>
  (await db.all(
    'SELECT branch_id FROM staff_branch_assignments WHERE staff_id = ? ORDER BY branch_id',
    staffId
  )).map((row) => row.branch_id);

export const replaceStaffBranchIds = async (db, staffId, branchIds) => {
  await db.run('DELETE FROM staff_branch_assignments WHERE staff_id = ?', staffId);
  for (const branchId of branchIds) {
    await db.run(
      'INSERT INTO staff_branch_assignments (staff_id, branch_id) VALUES (?, ?)',
      staffId,
      branchId
    );
  }
};

export const listStaff = async (db, options = {}) => {
  const opts = typeof options === 'string' ? { branchId: options } : (options || {});
  const branchId = opts.branchId ? String(opts.branchId).trim() : '';
  const role = opts.role ? String(opts.role).trim() : '';
  const keyword = opts.keyword ? String(opts.keyword).trim().toLowerCase() : '';
  const page = Number.isInteger(opts.page) && opts.page > 0 ? opts.page : null;
  const size = Number.isInteger(opts.size) && opts.size > 0 ? Math.min(opts.size, 100) : null;
  const useAdvanced = !!(role || keyword || page || size);

  // Giữ đường query cũ khi không dùng filter/phân trang để tương thích test/mock cũ.
  if (!useAdvanced) {
    const rows = branchId
      ? await db.all(
          `SELECT DISTINCT s.* FROM staff s
           JOIN staff_branch_assignments a ON a.staff_id = s.id
           WHERE s.deleted_at IS NULL AND a.branch_id = ? ORDER BY s.code`,
          branchId
        )
      : await db.all('SELECT * FROM staff WHERE deleted_at IS NULL ORDER BY code');
    const permissions = await permissionsOf(db, rows.map((row) => row.id));
    const data = await Promise.all(
      rows.map(async (row) =>
        mapStaff(row, permissions.get(row.id), await getStaffBranchIds(db, row.id))
      )
    );
    return { data, total: data.length, page: null, size: null };
  }

  const where = ['s.deleted_at IS NULL'];
  const params = [];
  if (branchId) {
    where.push('EXISTS (SELECT 1 FROM staff_branch_assignments a WHERE a.staff_id = s.id AND a.branch_id = ?)');
    params.push(branchId);
  }
  if (role) {
    const roleMap = { MANAGER: 'Quản lý', STAFF: 'Nhân viên', CASHIER: 'Nhân viên' };
    const mapped = roleMap[role.toUpperCase()] || role;
    where.push('s.role = ?');
    params.push(mapped);
  }
  if (keyword) {
    where.push("(LOWER(s.name) LIKE ? OR LOWER(s.email) LIKE ? OR LOWER(s.phone) LIKE ? OR LOWER(s.code) LIKE ?)");
    const like = `%${keyword}%`;
    params.push(like, like, like, like);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const countRow = await db.get(`SELECT COUNT(*) AS total FROM staff s ${whereSql}`, ...params);
  const total = Number(countRow?.total ?? 0);

  let sql = `SELECT s.* FROM staff s ${whereSql} ORDER BY s.code`;
  const pagingParams = [...params];
  if (page && size) {
    const offset = (page - 1) * size;
    sql += ' OFFSET ? ROWS FETCH NEXT ? ROWS ONLY';
    pagingParams.push(offset, size);
  }

  const rows = await db.all(sql, ...pagingParams);
  const permissions = await permissionsOf(db, rows.map((row) => row.id));
  const data = await Promise.all(
    rows.map(async (row) =>
      mapStaff(row, permissions.get(row.id), await getStaffBranchIds(db, row.id))
    )
  );
  return { data, total, page, size };
};

export const findStaffRow = (db, staffId) =>
  db.get('SELECT * FROM staff WHERE id = ?', staffId);

export const findStaffRowByEmail = (db, email) =>
  db.get('SELECT * FROM staff WHERE lower(email) = lower(?) AND deleted_at IS NULL', email);

export const findStaff = async (db, staffId) => {
  const row = await findStaffRow(db, staffId);
  if (!row) return null;
  return mapStaff(
    row,
    (await permissionsOf(db, [staffId])).get(staffId),
    await getStaffBranchIds(db, staffId)
  );
};

export const emailTaken = async (db, email, exceptId = null) => {
  const row = exceptId
    ? await db.get(
        'SELECT id FROM staff WHERE lower(email) = lower(?) AND deleted_at IS NULL AND id <> ?',
        email,
        exceptId
      )
    : await db.get(
        'SELECT id FROM staff WHERE lower(email) = lower(?) AND deleted_at IS NULL',
        email
      );
  return !!row;
};

/** Mã nhân viên kế tiếp trong chi nhánh: NV001 → NV002… */
export const nextStaffCode = async (db, branchId) => {
  const rows = await db.all('SELECT code FROM staff WHERE branch_id = ?', branchId);
  const numbers = rows
    .map((row) => Number.parseInt(String(row.code).replace(/\D/g, ''), 10))
    .filter((value) => Number.isFinite(value));
  const next = numbers.length > 0 ? Math.max(...numbers) + 1 : 1;
  return `NV${String(next).padStart(3, '0')}`;
};

export const insertStaff = async (db, member) => {
  await db.run(
    `INSERT INTO staff (id, branch_id, code, name, phone, citizen_id, email, role, status, is_cashier,
       is_logged_in_pos, last_active_pos_at, last_active_at, joined_at, last_login_at, lock_reason, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    member.id,
    member.branchId,
    member.code,
    member.name,
    member.phone ?? null,
    member.citizenId ?? null,
    member.email,
    member.role,
    member.status ?? 'ACTIVE',
    member.isCashier ? 1 : 0,
    0,
    null,
    member.lastActiveAt ?? null,
    member.joinedAt ?? null,
    member.lastLoginAt ?? null,
    member.lockReason ?? null,
    null
  );

  await setPermissions(db, member.id, member.permissions ?? {});
  return findStaff(db, member.id);
};

const STAFF_COLUMNS = {
  branchId: 'branch_id',
  code: 'code',
  name: 'name',
  phone: 'phone',
  email: 'email',
  role: 'role',
  status: 'status',
  isCashier: 'is_cashier',
  lastActiveAt: 'last_active_at',
  lastLoginAt: 'last_login_at',
  lockReason: 'lock_reason',
};

export const updateStaffRow = async (db, staffId, patch) => {
  const sets = [];
  const params = [];
  for (const [key, column] of Object.entries(STAFF_COLUMNS)) {
    if (Object.prototype.hasOwnProperty.call(patch, key)) {
      sets.push(`${column} = ?`);
      const value = patch[key];
      params.push(typeof value === 'boolean' ? (value ? 1 : 0) : value ?? null);
    }
  }
  if (sets.length === 0) return;
  params.push(staffId);
  await db.run(`UPDATE staff SET ${sets.join(', ')} WHERE id = ?`, ...params);
};

export const setPermissions = async (db, staffId, permissions) => {
  for (const key of PERMISSION_KEYS) {
    const enabled = permissions?.[key] ? 1 : 0;
    // SQL Server không có ON CONFLICT: thử UPDATE, chưa có dòng thì INSERT.
    await db.run(
      `UPDATE staff_permissions SET enabled = ? WHERE staff_id = ? AND permission = ?;
       IF @@ROWCOUNT = 0
         INSERT INTO staff_permissions (staff_id, permission, enabled) VALUES (?, ?, ?);`,
      enabled,
      staffId,
      key,
      staffId,
      key,
      enabled
    );
  }
};

export const softDeleteStaff = async (db, staffId, at) =>
  (await db.run('UPDATE staff SET deleted_at = ? WHERE id = ?', at, staffId)).changes;

/* ------------------------------ Tài khoản -------------------------------- */

export const findAccountByEmail = (db, email) =>
  db.get('SELECT * FROM accounts WHERE lower(email) = lower(?)', email);

export const findAccountByUserId = (db, userId) =>
  db.get('SELECT * FROM accounts WHERE user_id = ?', userId);

export const findAccountByStaffId = (db, staffId) =>
  db.get('SELECT * FROM accounts WHERE staff_id = ?', staffId);

export const insertAccount = (db, account) =>
  db.run(
    `INSERT INTO accounts (user_id, staff_id, name, email, password_hash, role, branch_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    account.userId,
    account.staffId ?? null,
    account.name,
    account.email,
    account.passwordHash,
    account.role,
    account.branchId ?? null
  );

export const updateAccountByUserId = async (db, userId, patch) => {
  const sets = [];
  const params = [];
  if (patch.name !== undefined) {
    sets.push('name = ?');
    params.push(patch.name);
  }
  if (patch.phone !== undefined) {
    sets.push('phone = ?');
    params.push(patch.phone);
  }
  if (patch.email !== undefined) {
    sets.push('email = ?');
    params.push(patch.email);
  }
  if (patch.passwordHash !== undefined) {
    sets.push('password_hash = ?');
    params.push(patch.passwordHash);
  }
  if (sets.length === 0) return;
  params.push(userId);
  await db.run(`UPDATE accounts SET ${sets.join(', ')} WHERE user_id = ?`, ...params);
};

export const updateAccountByStaffId = async (db, staffId, patch) => {
  const sets = [];
  const params = [];
  if (patch.name !== undefined) {
    sets.push('name = ?');
    params.push(patch.name);
  }
  if (patch.email !== undefined) {
    sets.push('email = ?');
    params.push(patch.email);
  }
  if (patch.role !== undefined) {
    sets.push('role = ?');
    params.push(patch.role);
  }
  if (patch.passwordHash !== undefined) {
    sets.push('password_hash = ?');
    params.push(patch.passwordHash);
  }
  if (patch.branchId !== undefined) {
    sets.push('branch_id = ?');
    params.push(patch.branchId);
  }
  if (sets.length === 0) return;
  params.push(staffId);
  await db.run(`UPDATE accounts SET ${sets.join(', ')} WHERE staff_id = ?`, ...params);
};

export const deleteAccountByStaffId = async (db, staffId) =>
  (await db.run('DELETE FROM accounts WHERE staff_id = ?', staffId)).changes;
