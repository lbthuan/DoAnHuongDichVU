/**
 * Identity Service v1 — Nhân viên theo chi nhánh & đang trực (Giai đoạn 2).
 *   - GET /api/v1/stores/:storeId/staff   (nhân viên của một chi nhánh)
 *   - GET /api/v1/staff/on-duty           (nhân viên đang hoạt động trong cửa sổ activeWindowMs)
 *
 * Đọc: mọi tài khoản đăng nhập; Manager/Staff chỉ xem chi nhánh được phân công (chi nhánh khác → 403).
 * Legacy /api/staff giữ nguyên, không sửa.
 */
import { badRequest, forbidden, notFound } from '../utils/errors.mjs';
import { canAccessBranch, effectiveBranchId, isSystemAdmin } from '../middleware/auth.mjs';
import * as staffService from '../services/staff.service.mjs';

const asText = (v) => (typeof v === 'string' ? v.trim() : '');

const assertStoreExists = async (db, storeId) => {
  const id = asText(storeId);
  if (!id) throw badRequest('Thiếu mã chi nhánh.');
  const row = await db.get('SELECT id, name FROM branches WHERE id = ?', id);
  if (!row) throw notFound('Không tìm thấy chi nhánh.');
  return row;
};

/** Danh sách nhân viên của một chi nhánh. */
export const listStoreStaffV1 = async (db, auth, storeId) => {
  const store = await assertStoreExists(db, storeId);
  if (!isSystemAdmin(auth) && !canAccessBranch(auth, store.id)) {
    throw forbidden('Bạn chỉ xem được nhân viên chi nhánh của mình.');
  }
  const result = await staffService.list(db, auth, { branchId: store.id });
  return { data: result.data, meta: { total: result.data.length } };
};

/** Danh sách nhân viên đang hoạt động (đang trực) — lọc theo chi nhánh nếu có. */
export const listOnDutyV1 = async (db, auth, query = {}) => {
  const requested = asText(query.storeId) || asText(query.branchId) || null;
  const branchId = effectiveBranchId(auth, requested);
  const result = await staffService.list(db, auth, { branchId: branchId || undefined });
  const data = result.data.filter((member) => member.isActive === true);
  return { data, meta: { total: data.length } };
};

/**
 * GET /api/v1/stores/:storeId/staff/on-duty (FR-ID-08, BR-ID-03)
 * Nhân viên thu ngân đang trực tại chi nhánh (session còn hoạt động trong 30 phút).
 */
export const listStoreOnDutyV1 = async (db, auth, storeId) => {
  const store = await assertStoreExists(db, storeId);
  if (!isSystemAdmin(auth) && !canAccessBranch(auth, store.id)) {
    throw forbidden('Bạn chỉ xem được dữ liệu chi nhánh của mình.');
  }

  const rows = await db.all(
    `SELECT s.user_id, s.role, s.login_at, s.last_active_at,
            COALESCE(st.name, a.name, N'') AS full_name,
            COALESCE(st.phone, a.phone, N'') AS phone,
            COALESCE(st.email, a.email, N'') AS email
     FROM user_sessions s
     LEFT JOIN accounts a ON a.user_id = s.user_id
     LEFT JOIN staff st ON st.id = a.staff_id
     WHERE s.store_id = ?
       AND s.role = 'CASHIER'
       AND s.logout_at IS NULL
       AND s.last_active_at >= DATEADD(MINUTE, -30, SYSUTCDATETIME())
     ORDER BY s.last_active_at DESC, s.login_at DESC`
  , store.id);

  // Mỗi user chỉ lấy 1 dòng mới nhất.
  const seen = new Set();
  const data = [];
  for (const row of rows) {
    if (seen.has(row.user_id)) continue;
    seen.add(row.user_id);
    data.push({
      userId: row.user_id,
      fullName: row.full_name ?? '',
      phone: row.phone ?? '',
      email: row.email ?? '',
      role: row.role,
      loginAt: row.login_at ? new Date(row.login_at).toISOString() : null,
      lastActiveAt: row.last_active_at ? new Date(row.last_active_at).toISOString() : null,
    });
  }

  return { data, meta: { total: data.length, storeId: store.id } };
};

/** GET /internal/staff/on-duty/count?storeId=... — đếm thu ngân đang trực theo BR-ID-03. */
export const countOnDutyV1 = async (db, storeId) => {
  const raw = asText(storeId);
  const id = raw && raw.toUpperCase() !== 'ALL' ? raw : '';
  const where = [
    "role = 'CASHIER'",
    'logout_at IS NULL',
    'last_active_at >= DATEADD(MINUTE, -30, SYSUTCDATETIME())',
  ];
  const params = [];
  if (id) {
    where.push('store_id = ?');
    params.push(id);
  }
  const row = await db.get(
    `SELECT COUNT(DISTINCT user_id) AS total FROM user_sessions WHERE ${where.join(' AND ')}`,
    ...params
  );
  return { data: { count: Number(row?.total ?? 0) } };
};

export const registerStaffV1Routes = (router) => {
  router.get(
    '/api/v1/stores/:storeId/staff/on-duty',
    async ({ db, auth, params }) => listStoreOnDutyV1(db, auth, params.storeId),
    { permission: null }
  );

  router.get(
    '/api/v1/stores/:storeId/staff',
    async ({ db, auth, params }) => listStoreStaffV1(db, auth, params.storeId),
    { permission: null }
  );

  router.get(
    '/api/v1/staff/on-duty',
    async ({ db, auth, query }) => listOnDutyV1(db, auth, query),
    { permission: null }
  );

  // INTERNAL: GET /internal/staff/on-duty/count
  router.get(
    '/internal/staff/on-duty/count',
    async ({ db, query }) => countOnDutyV1(db, query.storeId),
    { internal: true }
  );
};
