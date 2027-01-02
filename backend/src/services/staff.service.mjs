/** Service nhân viên: CRUD, phân quyền, khoá/mở khoá, xoá mềm + tài khoản. */
import { withTransaction } from '../db/connection.mjs';
import { randomBytes } from 'node:crypto';
import {
  assertCanWrite,
  canAccessBranch,
  effectiveBranchId,
  isSystemAdmin,
} from '../middleware/auth.mjs';
import { AppError, badRequest, hasFields, notFound } from '../utils/errors.mjs';
import { generateTemporaryPassword, hashPassword } from '../utils/password.mjs';
import { newId } from '../utils/ids.mjs';
import { listBranchesByIds } from '../repositories/catalog.repository.mjs';
import { notifyAccount } from '../repositories/notifications.repository.mjs';
import { isEmailConfigured, sendEmail } from './email.service.mjs';
import { credentialsEmailHtml } from './email.templates.mjs';
import {
  accountRoleOf,
  PERMISSION_KEYS,
  ROLE_PRESETS,
  roleKeyOf,
  staffRoleLabelOf,
} from '../db/rows.mjs';
import {
  deleteAccountByStaffId,
  emailTaken,
  findAccountByStaffId,
  findStaff,
  getStaffPermissions,
  getStaffBranchIds,
  findStaffRow,
  insertAccount,
  insertStaff,
  listStaff,
  nextStaffCode,
  setPermissions,
  replaceStaffBranchIds,
  softDeleteStaff,
  updateAccountByStaffId,
  updateAccountByUserId,
  updateStaffRow,
} from '../repositories/staff.repository.mjs';

const asText = (value) => (typeof value === 'string' ? value.trim() : '');
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const temporaryPassword = () => randomBytes(12).toString('base64url');

const sendCredentialsEmail = async ({ name, email, password, subject }) =>
  sendEmail({
    to: email,
    subject,
    html: credentialsEmailHtml({ name, email, password }),
    text: [
      `Xin chào ${name},`,
      '',
      'Tài khoản Store Manager của bạn đã sẵn sàng.',
      `Email đăng nhập: ${email}`,
      `Mật khẩu tạm thời: ${password}`,
      '',
      'Vui lòng đăng nhập và đổi mật khẩu ngay sau lần đăng nhập đầu tiên.',
      'Nếu bạn không mong đợi email này, hãy liên hệ quản trị viên cửa hàng.',
    ].join('\n'),
  });


const normalizePermissions = (input, fallback) =>
  Object.fromEntries(
    PERMISSION_KEYS.map((key) => [
      key,
      typeof input?.[key] === 'boolean' ? input[key] : !!fallback?.[key],
    ])
  );

const PERMISSION_LABELS = {
  orders: 'Đơn hàng và thanh toán',
  products: 'Thông tin sản phẩm',
  pricing: 'Xem/chỉnh giá bán',
  import: 'Nhập kho',
  inventory: 'Quản lý kho hàng',
  revenue: 'Doanh thu và lợi nhuận',
  staff: 'Quản lý nhân viên',
};

const assertManagerMayManageMember = (auth, row, branchIds = [row.branch_id]) => {
  if (isSystemAdmin(auth)) return;
  const assigned = auth.branchIds?.length ? auth.branchIds : [auth.branchId];
  if (!branchIds.some((branchId) => assigned.includes(branchId))) {
    throw new AppError(403, 'FORBIDDEN', 'Bạn chỉ thao tác được trên nhân viên chi nhánh mình.');
  }
  if (auth.staffId === row.id || roleKeyOf(row.role) === 'MANAGER') {
    throw new AppError(403, 'FORBIDDEN', 'Chỉ Admin mới được quản lý tài khoản Quản lý.');
  }
};

export const list = async (db, auth, query = {}) => {
  const branchId = effectiveBranchId(auth, query.branchId);
  const page = query.page !== undefined ? Number.parseInt(query.page, 10) : null;
  const size = query.size !== undefined ? Number.parseInt(query.size, 10) : null;
  const result = await listStaff(db, {
    branchId: branchId || undefined,
    role: asText(query.role) || undefined,
    keyword: asText(query.keyword) || undefined,
    page: Number.isInteger(page) && page > 0 ? page : null,
    size: Number.isInteger(size) && size > 0 ? size : null,
  });
  const meta = { total: result.total };
  if (result.page && result.size) {
    meta.page = result.page;
    meta.size = result.size;
    meta.totalPages = Math.max(1, Math.ceil(result.total / result.size));
  }
  return { data: result.data, meta };
};

/** Chi tiết một nhân viên: Admin hoặc người thuộc chi nhánh được phân công của nhân viên đó. */
export const getById = async (db, auth, staffId) => {
  const row = await findStaffRow(db, staffId);
  if (!row || row.deleted_at) throw notFound('Không tìm thấy nhân viên.');
  const branchIds = await getStaffBranchIds(db, staffId);
  const memberBranches = branchIds.length > 0 ? branchIds : [row.branch_id];
  if (!isSystemAdmin(auth) && !memberBranches.some((branchId) => canAccessBranch(auth, branchId))) {
    throw new AppError(403, 'FORBIDDEN', 'Bạn chỉ xem được nhân viên chi nhánh của mình.');
  }
  return { data: await findStaff(db, staffId) };
};

export const create = async (db, auth, body) => {
  const name = asText(body.name);
  const email = asText(body.email).toLowerCase();
  const phone = asText(body.phone);
  const citizenId = asText(body.citizenId);
  const branchId = asText(body.branchId);
  const branchIds = [...new Set(
    Array.isArray(body.branchIds) && body.branchIds.length > 0
      ? body.branchIds.map(asText).filter(Boolean)
      : branchId ? [branchId] : []
  )];
  const role = staffRoleLabelOf(asText(body.role) || 'STAFF');

  const fields = {};
  if (!isSystemAdmin(auth) && roleKeyOf(role) === 'MANAGER') {
    throw new AppError(403, 'FORBIDDEN', 'Chỉ Admin mới được cấp chức danh Quản lý và tài khoản đăng nhập.');
  }
  if (!name) fields.name = 'Bắt buộc';
  if (!email) fields.email = 'Bắt buộc';
  else if (!EMAIL_PATTERN.test(email)) fields.email = 'Email không hợp lệ';
  if (!phone) fields.phone = 'Bắt buộc';
  if (citizenId && !/^\d{12}$/.test(citizenId)) fields.citizenId = 'CCCD phải gồm đúng 12 chữ số';
  if (!branchId) fields.branchId = 'Bắt buộc';
  if (branchIds.length === 0 || !branchIds.includes(branchId)) {
    fields.branchIds = 'Phải chọn ít nhất một chi nhánh, bao gồm chi nhánh chính';
  }
  if (hasFields(fields)) {
    throw badRequest('Vui lòng kiểm tra lại thông tin nhân viên.', fields);
  }

  for (const assignedBranchId of branchIds) {
    await assertCanWrite(db, auth, assignedBranchId);
  }
  if (!isSystemAdmin(auth) && branchIds.length > 1) {
    throw new AppError(403, 'FORBIDDEN', 'Chỉ Admin mới được phân công nhân viên sang nhiều chi nhánh.');
  }
  if (await emailTaken(db, email)) {
    throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'Email này đã được sử dụng cho nhân viên khác.', {
      email: 'Email đã tồn tại',
    });
  }

  const rawPassword = typeof body.password === 'string' ? body.password.trim() : '';
  if (rawPassword && rawPassword.length < 6) {
    throw badRequest('Mật khẩu đăng nhập cần ít nhất 6 ký tự.', { password: 'Tối thiểu 6 ký tự' });
  }

  // Chỉ kiểm tra SMTP sau khi dữ liệu/quyền/trùng email đã hợp lệ: trùng email
  // luôn trả 409 trước, và không tạo nhân viên khi không gửi được mail.
  if (!isEmailConfigured()) {
    throw new AppError(503, 'EMAIL_NOT_CONFIGURED', 'Chưa cấu hình SMTP. Hãy cấu hình email trước khi tạo tài khoản nhân viên.');
  }

  const roleKey = roleKeyOf(role);
  const emailConfigured = isEmailConfigured();
  const initialPassword = rawPassword || (emailConfigured ? temporaryPassword() : generateTemporaryPassword());
  const permissions = normalizePermissions(
    isSystemAdmin(auth) ? body.permissions : null,
    ROLE_PRESETS[roleKey]
  );
  // Nhân viên không bao giờ thấy chức năng quản lý nhân viên — chỉ Quản lý mới có.
  if (roleKey !== 'MANAGER') permissions.staff = false;
  if (roleKey !== 'MANAGER') permissions.pricing = false;

  const created = await withTransaction(async (tx) => {
    const id = newId('st');
    await insertStaff(tx, {
      id,
      branchId,
      code: await nextStaffCode(tx, branchId),
      name,
      phone,
      citizenId,
      email,
      role,
      status: 'ACTIVE',
      isCashier: !!body.isCashier,
      lastActiveAt: null,
      joinedAt: new Date(),
      lastLoginAt: null,
      lockReason: null,
      permissions,
    });
    await replaceStaffBranchIds(tx, id, branchIds);
    const member = await findStaff(tx, id);

    // Mọi nhân viên đều có tài khoản đăng nhập ứng dụng.
    await insertAccount(tx, {
      userId: member.id,
      staffId: member.id,
      name: member.name,
      email: member.email,
      passwordHash: hashPassword(initialPassword),
      role: accountRoleOf(role),
      branchId: member.branchId,
    });

    return member;
  });

  if (!emailConfigured) {
    // Chưa cấu hình SMTP: tạo tài khoản thành công, trả mật khẩu tạm một lần nếu hệ thống tự sinh.
    if (rawPassword) {
      return {
        data: created,
        message: `Đã tạo tài khoản ${created.email}. Chưa cấu hình SMTP nên hệ thống không gửi email.`,
      };
    }
    return {
      data: { ...created, temporaryPassword: initialPassword },
      message: `Đã tạo tài khoản ${created.email}. Mật khẩu tạm: ${initialPassword} (chỉ hiện một lần).`,
    };
  }

  try {
    await sendCredentialsEmail({
      name: created.name,
      email: created.email,
      password: initialPassword,
      subject: 'Tài khoản Store Manager của bạn',
    });
    return { data: created, message: `Đã tạo tài khoản và gửi thông tin đăng nhập tới ${created.email}.` };
  } catch (error) {
    console.error('[email] Could not send new staff credentials:', error?.message ?? error);
    await withTransaction(async (tx) => {
      await deleteAccountByStaffId(tx, created.id);
      await softDeleteStaff(tx, created.id, new Date());
    });
    throw new AppError(503, 'EMAIL_DELIVERY_FAILED', 'Không gửi được email tài khoản; nhân viên chưa được tạo. Kiểm tra SMTP rồi thử lại.');
  }
};

export const update = async (db, auth, staffId, body) => {
  const row = await findStaffRow(db, staffId);
  if (!row || row.deleted_at) throw notFound('Không tìm thấy nhân viên.');
  const currentBranchIds = await getStaffBranchIds(db, staffId);
  assertManagerMayManageMember(auth, row, currentBranchIds);
  const targetAccount = await findAccountByStaffId(db, staffId);
  if (targetAccount?.role === 'ADMIN') {
    throw new AppError(403, 'FORBIDDEN', 'Không thể thay đổi tài khoản Admin.');
  }

  const patch = {};

  if ('email' in body) {
    const email = asText(body.email).toLowerCase();
    if (!email || !EMAIL_PATTERN.test(email)) {
      throw badRequest('Email không hợp lệ.', { email: 'Email không hợp lệ' });
    }
    if (await emailTaken(db, email, staffId)) {
      throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'Email này đã được sử dụng.', {
        email: 'Email đã tồn tại',
      });
    }
    patch.email = email;
  }

  if ('name' in body) {
    const name = asText(body.name);
    if (!name) throw badRequest('Tên nhân viên không được để trống.', { name: 'Bắt buộc' });
    patch.name = name;
  }

  if ('phone' in body) {
    const phone = asText(body.phone);
    if (!phone) {
      throw badRequest('Số điện thoại không được để trống.', { phone: 'Bắt buộc' });
    }
    patch.phone = phone;
  }

  if ('branchId' in body) {
    const branchId = asText(body.branchId);
    patch.branchId = branchId;
  }
  if ('branchIds' in body || 'branchId' in body) {
    const branchIds = [...new Set(
      Array.isArray(body.branchIds)
        ? body.branchIds.map(asText).filter(Boolean)
        : [patch.branchId ?? row.branch_id]
    )];
    const primaryBranchId = patch.branchId ?? row.branch_id;
    if (branchIds.length === 0 || !branchIds.includes(primaryBranchId)) {
      throw badRequest('Chi nhánh chính phải nằm trong các chi nhánh được phân công.', {
        branchIds: 'Chọn ít nhất một chi nhánh và bao gồm chi nhánh chính',
      });
    }
    if (
      !isSystemAdmin(auth) &&
      branchIds.length > 1 &&
      (branchIds.length !== currentBranchIds.length ||
        branchIds.some((branchId) => !currentBranchIds.includes(branchId)))
    ) {
      throw new AppError(403, 'FORBIDDEN', 'Chỉ Admin mới được phân công nhân viên sang nhiều chi nhánh.');
    }
    for (const branchId of branchIds) await assertCanWrite(db, auth, branchId);
    if (primaryBranchId !== row.branch_id) patch.code = await nextStaffCode(db, primaryBranchId);
    patch.branchId = primaryBranchId;
    patch.branchIds = branchIds;
  }

  if ('role' in body) {
    const requestedRole = asText(body.role);
    if (!requestedRole) throw badRequest('Vai trò không hợp lệ.', { role: 'Bắt buộc' });
    const role = staffRoleLabelOf(requestedRole);
    if (!isSystemAdmin(auth) && roleKeyOf(role) === 'MANAGER') {
      throw new AppError(403, 'FORBIDDEN', 'Chỉ Admin mới được cấp chức danh Quản lý.');
    }
    patch.role = role;
  }

  if (Object.keys(patch).length === 0) {
    return { data: await findStaff(db, staffId), message: 'Không có thay đổi nào.' };
  }

  return withTransaction(async (tx) => {
    const { branchIds, ...staffPatch } = patch;
    await updateStaffRow(tx, staffId, staffPatch);
    if (branchIds) await replaceStaffBranchIds(tx, staffId, branchIds);
    const accountPatch = {
      ...(patch.email ? { email: patch.email } : {}),
      ...(patch.name ? { name: patch.name } : {}),
      ...(patch.branchId ? { branchId: patch.branchId } : {}),
      ...(patch.role ? { role: accountRoleOf(patch.role) } : {}),
    };
    await updateAccountByStaffId(tx, staffId, accountPatch);
    if (patch.role) {
      const roleKey = roleKeyOf(patch.role);
      const perms = { ...ROLE_PRESETS[roleKey] };
      if (roleKey !== 'MANAGER') {
        perms.staff = false;
        perms.pricing = false;
      }
      await setPermissions(tx, staffId, perms);
    }
    return { data: await findStaff(tx, staffId), message: 'Đã cập nhật thông tin nhân viên' };
  });
};

export const updatePermissions = async (db, auth, staffId, body) => {
  if (!isSystemAdmin(auth)) {
    throw new AppError(403, 'FORBIDDEN', 'Chỉ Admin được thay đổi phân quyền nhân viên.');
  }
  const row = await findStaffRow(db, staffId);
  if (!row || row.deleted_at) throw notFound('Không tìm thấy nhân viên.');
  const assignedBranchIds = await getStaffBranchIds(db, staffId);
  assertManagerMayManageMember(auth, row, assignedBranchIds);
  const oldRoleKey = roleKeyOf(row.role);
  const oldPermissions = normalizePermissions(
    await getStaffPermissions(db, staffId),
    ROLE_PRESETS[oldRoleKey]
  );

  const requestedRole = asText(body.role);
  if (!requestedRole) throw badRequest('Thiếu vai trò nhân viên.', { role: 'Bắt buộc' });
  const requestedRoleLabel = staffRoleLabelOf(requestedRole);
  const requestedRoleKey = roleKeyOf(requestedRoleLabel);
  const permissions = normalizePermissions(body.permissions, ROLE_PRESETS[requestedRoleKey]);
  // Quyền "Quản lý nhân viên" chính là cờ xác định MANAGER/STAFF.
  const roleKey = permissions.staff ? 'MANAGER' : 'STAFF';
  const role = staffRoleLabelOf(roleKey);
  // Nhân viên không bao giờ thấy chức năng quản lý nhân viên.
  if (roleKey !== 'MANAGER') {
    permissions.staff = false;
    permissions.pricing = false;
  }

  const targetAccount = await findAccountByStaffId(db, staffId);
  if (targetAccount?.role === 'ADMIN') {
    throw new AppError(403, 'FORBIDDEN', 'Không thể thay đổi tài khoản Admin.');
  }
  const changedPermissions = PERMISSION_KEYS.filter(
    (key) => oldPermissions[key] !== permissions[key]
  );
  const roleChanged = oldRoleKey !== roleKey;
  const permissionChanged = changedPermissions.length > 0 || roleChanged;
  const branchIds = assignedBranchIds.length > 0 ? assignedBranchIds : [row.branch_id];
  const branches = await listBranchesByIds(db, branchIds);
  const branchNames = branches.map((branch) => branch.name);
  const branchDescription = branchNames.length > 0 ? branchNames.join(', ') : branchIds.join(', ');
  const changedSummary = changedPermissions
    .map((key) => `${PERMISSION_LABELS[key]}: ${permissions[key] ? 'đã bật' : 'đã tắt'}`)
    .join('; ');
  const currentRoleLabel = roleKey === 'MANAGER' ? 'Quản lý' : 'Nhân viên';
  const notificationMessage = [
    roleChanged ? `Vai trò hiện tại của bạn: ${currentRoleLabel}.` : '',
    `Phạm vi chi nhánh: ${branchDescription}.`,
    changedSummary ? `Quyền thay đổi: ${changedSummary}.` : '',
  ].filter(Boolean).join(' ');
  const notificationEventId = permissionChanged ? newId('perm') : null;
  return withTransaction(async (tx) => {
    await updateStaffRow(tx, staffId, { role });
    await setPermissions(tx, staffId, permissions);
    if (targetAccount) {
      await updateAccountByStaffId(tx, staffId, { role: accountRoleOf(role) });
    } else {
      // Hồ sơ cũ thiếu tài khoản: tạo bổ sung để mọi nhân viên đăng nhập được.
      await insertAccount(tx, {
        userId: staffId,
        staffId,
        name: row.name,
        email: row.email,
        passwordHash: hashPassword(DEFAULT_STAFF_PASSWORD),
        role: accountRoleOf(role),
        branchId: row.branch_id,
      });
    }
    if (permissionChanged) {
      await notifyAccount(tx, targetAccount?.user_id ?? staffId, {
        type: 'STAFF_PERMISSION',
        title: roleChanged && roleKey === 'STAFF'
          ? 'Bạn đã được đổi quyền thành Nhân viên'
          : 'Quyền truy cập của bạn đã thay đổi',
        message: notificationMessage,
        entityType: 'STAFF',
        entityId: staffId,
        idempotencyKey: notificationEventId,
        adminCopy: {
          title: 'Quyền truy cập nhân viên đã thay đổi',
          message: `Quyền truy cập của ${row.name} đã thay đổi. ${notificationMessage}`,
        },
      });
    }
    return { data: await findStaff(tx, staffId), message: 'Đã lưu phân quyền nhân viên' };
  });
};

export const lock = async (db, auth, staffId, body) => {
  const row = await findStaffRow(db, staffId);
  if (!row || row.deleted_at) throw notFound('Không tìm thấy nhân viên.');
  assertManagerMayManageMember(auth, row, await getStaffBranchIds(db, staffId));

  await updateStaffRow(db, staffId, {
    status: 'LOCKED',
    lockReason: asText(body.lockReason) || null,
    lastActiveAt: null,
  });
  return { data: await findStaff(db, staffId), message: 'Đã khoá tài khoản nhân viên' };
};

export const unlock = async (db, auth, staffId) => {
  const row = await findStaffRow(db, staffId);
  if (!row || row.deleted_at) throw notFound('Không tìm thấy nhân viên.');
  assertManagerMayManageMember(auth, row, await getStaffBranchIds(db, staffId));

  await updateStaffRow(db, staffId, { status: 'ACTIVE', lockReason: null });
  return { data: await findStaff(db, staffId), message: 'Đã mở khoá tài khoản nhân viên' };
};

export const resetPassword = async (db, auth, staffId) => {
  const row = await findStaffRow(db, staffId);
  if (!row || row.deleted_at) throw notFound('Không tìm thấy nhân viên.');
  assertManagerMayManageMember(auth, row, await getStaffBranchIds(db, staffId));
  const account = await findAccountByStaffId(db, staffId);
  if (!account) throw notFound('Không tìm thấy tài khoản đăng nhập.');
  if (!isEmailConfigured()) {
    // Không có cấu hình SMTP: sinh mật khẩu tạm ngẫu nhiên, lưu bản băm và
    // trả mật khẩu tạm đúng một lần trong phản hồi để Admin gửi lại nhân viên.
    const nextPassword = generateTemporaryPassword();
    await updateAccountByUserId(db, account.user_id, {
      passwordHash: hashPassword(nextPassword),
    });
    return {
      data: { id: staffId, temporaryPassword: nextPassword },
      message: `Đã đặt lại mật khẩu cho ${row.name}. Mật khẩu tạm: ${nextPassword} (chỉ hiện một lần)`,
    };
  }
  const nextPassword = temporaryPassword();
  await updateAccountByStaffId(db, staffId, { passwordHash: hashPassword(nextPassword) });
  try {
    await sendCredentialsEmail({
      name: row.name,
      email: row.email,
      password: nextPassword,
      subject: 'Đặt lại mật khẩu Store Manager',
    });
    return { data: null, message: `Đã đặt lại mật khẩu và gửi tới ${row.email}.` };
  } catch (error) {
    console.error('[email] Could not send reset password:', error?.message ?? error);
    await updateAccountByStaffId(db, staffId, { passwordHash: account.password_hash });
    throw new AppError(503, 'EMAIL_DELIVERY_FAILED', 'Không gửi được email đặt lại; mật khẩu cũ vẫn còn hiệu lực. Kiểm tra SMTP rồi thử lại.');
  }
};

export const remove = async (db, auth, staffId) =>
  withTransaction(async (tx) => {
    const row = await findStaffRow(tx, staffId);
    if (!row || row.deleted_at) throw notFound('Không tìm thấy nhân viên.');
    if (auth.staffId === staffId) {
      throw badRequest('Không thể xoá chính tài khoản đang đăng nhập.');
    }
    assertManagerMayManageMember(auth, row, await getStaffBranchIds(tx, staffId));

    const account = await findAccountByStaffId(tx, staffId);
    if (account?.role === 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Không thể xoá tài khoản Admin.');
    }

    // Xoá mềm: giữ tên trên đơn cũ, chặn đăng nhập bằng cách xoá tài khoản.
    await softDeleteStaff(tx, staffId, new Date());
    await deleteAccountByStaffId(tx, staffId);

    return { data: null, message: 'Đã xoá nhân viên khỏi hệ thống' };
  });
