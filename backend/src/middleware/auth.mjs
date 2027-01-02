/**
 * Xác thực Bearer token (HMAC-SHA256, 12 giờ) và phân quyền theo chi nhánh:
 * ADMIN (chủ hệ thống, không gắn hồ sơ) xem mọi chi nhánh; MANAGER và STAFF
 * (tài khoản nhân viên) chỉ xem/ghi trong các chi nhánh được phân công.
 */
import crypto from 'node:crypto';
import { config } from '../config.mjs';
import { AppError, forbidden, unauthorized } from '../utils/errors.mjs';
import {
  findAccountByUserId,
  getStaffBranchIds,
  findStaffRow,
} from '../repositories/staff.repository.mjs';
import { findBranch } from '../repositories/catalog.repository.mjs';
import { callInternalService } from '../v1/httpClient.mjs';
import { isSeparatedSoaDb } from '../v1/crossServiceLookup.mjs';

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

export const signToken = (userId, extra = {}) => {
  const header = encode({ alg: 'HS256', typ: 'JWT' });
  const payload = encode({ sub: userId, ...extra, exp: Date.now() + config.tokenTtlMs });
  const signature = crypto
    .createHmac('sha256', config.tokenSecret)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
};

/** Kiểm tra chữ ký + hạn token (API Gateway dùng để gắn X-User-Id). */
export const verifyToken = (token) => {
  const [header, payload, signature] = token.split('.');
  if (!header || !payload || !signature) return null;

  const expected = crypto
    .createHmac('sha256', config.tokenSecret)
    .update(`${header}.${payload}`)
    .digest('base64url');

  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (
    actualBuffer.length !== expectedBuffer.length ||
    !crypto.timingSafeEqual(actualBuffer, expectedBuffer)
  ) {
    return null;
  }

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data?.sub || !data?.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
};

/** Trả về danh tính và các chi nhánh được phân công, hoặc ném 401. */
export const authenticate = async (db, req) => {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const payload = token ? verifyToken(token) : null;
  if (!payload) throw unauthorized();

  if (isSeparatedSoaDb(db, 'identity')) {
    return callInternalService({
      service: 'identity',
      method: 'GET',
      path: '/internal/auth/verify',
      headers: { Authorization: `Bearer ${token}` },
      caller: db?.databaseName || 'report-service',
      traceId: req.headers?.['x-trace-id'] ?? '',
    });
  }

  const account = await findAccountByUserId(db, payload.sub);
  if (!account) throw unauthorized('Phiên đăng nhập không còn hiệu lực.');

  if (payload.sessionId) {
    const session = await db
      .get('SELECT logout_at FROM user_sessions WHERE id = ? AND user_id = ?', payload.sessionId, payload.sub)
      .catch(() => null);
    if (session?.logout_at) {
      throw unauthorized('Phiên đăng nhập đã được đăng xuất.');
    }
  }

  const staff = account.staff_id ? await findStaffRow(db, account.staff_id) : null;
  if (account.staff_id && (!staff || staff.deleted_at)) {
    throw unauthorized('Tài khoản không còn tồn tại.');
  }
  if (staff?.status === 'LOCKED') {
    throw new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản đã bị khoá, vui lòng liên hệ quản lý.');
  }

  const branchIds = staff ? await getStaffBranchIds(db, staff.id) : [];
  return {
    id: account.user_id,
    name: staff?.name ?? account.name,
    email: staff?.email ?? account.email,
    role: account.role,
    staffRole: staff?.role ?? null,
    branchId: staff?.branch_id ?? account.branch_id ?? null,
    branchIds: branchIds.length > 0 ? branchIds : staff?.branch_id ? [staff.branch_id] : [],
    staffId: account.staff_id ?? null,
  };
};

/**
 * Quản trị hệ thống = tài khoản ADMIN không gắn hồ sơ nhân viên. Mọi tài khoản
 * còn lại (kể cả role ADMIN nhưng có staff_id) đều chịu bảng staff_permissions.
 */
export const isSystemAdmin = (auth) => auth.role === 'ADMIN' && !auth.staffId;

/** Chặn request khi nhân viên không bật quyền ghi trên route đang gọi. */
export const hasPermission = async (db, auth, permission) => {
  if (isSystemAdmin(auth)) return true;
  if (
    (permission === 'staff' || permission === 'pricing') &&
    auth.staffRole !== 'Quản lý'
  ) {
    return false;
  }
  if (!auth.staffId) return false;
  if (auth.permissions && typeof auth.permissions === 'object') {
    return !!auth.permissions[permission];
  }
  if (!db || isSeparatedSoaDb(db, 'identity')) {
    return false;
  }
  const row = await db.get(
    'SELECT enabled FROM staff_permissions WHERE staff_id = ? AND permission = ?',
    auth.staffId,
    permission
  );
  return !!row?.enabled;
};

export const assertRequestPermission = async (db, auth, route) => {
  if (isSystemAdmin(auth)) return;
  const permission = route?.permission;
  if (!permission) return;
  if (permission === 'revenue' && auth.staffRole === 'Quản lý') return;
  if (!auth.staffId) throw forbidden('Tài khoản chưa được gán quyền nhân viên.');
  if (await hasPermission(db, auth, permission)) return;
  throw forbidden('Tài khoản không có quyền thực hiện chức năng này.');
};

/** Chi nhánh hiệu lực của request đọc: được phân công cho nhân viên, mọi chi nhánh cho Admin. */
export const effectiveBranchId = (auth, requested) => {
  if (!isSystemAdmin(auth)) {
    const assigned = auth.branchIds?.length ? auth.branchIds : auth.branchId ? [auth.branchId] : [];
    if (assigned.length === 0) throw forbidden('Tài khoản chưa được gán chi nhánh.');
    if (requested && requested !== 'ALL' && !assigned.includes(requested)) {
      throw forbidden('Bạn chỉ xem được dữ liệu chi nhánh của mình.');
    }
    if (requested === 'ALL') throw forbidden('Bạn chỉ xem được chi nhánh đã được Admin phân công.');
    return requested || auth.branchId;
  }
  if (!requested || requested === 'ALL') return null;
  return requested;
};

export const canAccessBranch = (auth, branchId) => {
  if (isSystemAdmin(auth)) return true;
  const assigned = auth.branchIds?.length
    ? auth.branchIds
    : auth.branchId
      ? [auth.branchId]
      : [];
  return assigned.includes(branchId);
};

/** Revenue reports are limited to assigned branches unless the user is system Admin. */
export const effectiveRevenueBranchId = async (db, auth, requested) => {
  if (!isSystemAdmin(auth)) return effectiveBranchId(auth, requested);
  if (!requested || requested === 'ALL') return null;
  const branch = await findBranch(db, requested);
  if (!branch) throw forbidden('Chi nhánh không tồn tại hoặc không hợp lệ.');
  return requested;
};

/** Kiểm tra ghi dữ liệu vào chi nhánh; trả về chi nhánh nếu hợp lệ. */
export const assertCanWrite = async (db, auth, branchId) => {
  const branch = branchId ? await findBranch(db, branchId) : null;
  if (!branch) throw forbidden('Chi nhánh không tồn tại hoặc bạn không có quyền.');
  if (!canAccessBranch(auth, branchId)) {
    throw forbidden('Bạn chỉ thao tác được trên chi nhánh của mình.');
  }
  return branch;
};
