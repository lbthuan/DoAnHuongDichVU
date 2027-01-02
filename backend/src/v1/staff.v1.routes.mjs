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

export const registerStaffV1Routes = (router) => {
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
};
