/**
 * Identity Service v1 — Quản lý người dùng (gộp hồ sơ nhân viên + tài khoản đăng nhập).
 *
 * Mỗi "user" là một hồ sơ `staff` kèm `accounts` (staffService tự tạo tài khoản khi
 * tạo nhân viên). Chỉ bọc lại staffService sẵn có; quyền `staff`; các kiểm tra chi
 * nhánh / Quản lý nằm trong service. Toàn bộ API người dùng dùng /api/v1/users.
 *
 *   - GET    /api/v1/users                 (lọc storeId/branchId)
 *   - GET    /api/v1/users/:id
 *   - POST   /api/v1/users                 (tạo nhân viên + tài khoản)
 *   - PATCH  /api/v1/users/:id
 *   - PATCH  /api/v1/users/:id/permissions    (chỉ Admin — service chặn)
 *   - POST   /api/v1/users/:id/lock
 *   - POST   /api/v1/users/:id/unlock
 *   - POST   /api/v1/users/:id/reset-password
 *   - DELETE /api/v1/users/:id             (xoá mềm, xoá tài khoản đăng nhập)
 */
import { readJsonBody } from '../http/respond.mjs';
import * as staffService from '../services/staff.service.mjs';

const asText = (v) => (typeof v === 'string' ? v.trim() : '');
const STAFF = { permission: 'staff' };

export const registerUsersV1Routes = (router) => {
  router.get(
    '/api/v1/users',
    ({ db, auth, query }) =>
      staffService.list(db, auth, {
        branchId: asText(query.storeId) || asText(query.branchId) || undefined,
        role: asText(query.role) || undefined,
        keyword: asText(query.keyword) || asText(query.q) || undefined,
        page: query.page,
        size: query.size,
      }),
    STAFF
  );

  router.get(
    '/api/v1/users/:id',
    ({ db, auth, params }) => staffService.getById(db, auth, params.id),
    STAFF
  );

  router.post(
    '/api/v1/users',
    async ({ db, auth, req }) => staffService.create(db, auth, await readJsonBody(req)),
    STAFF
  );

  router.patch(
    '/api/v1/users/:id',
    async ({ db, auth, params, req }) =>
      staffService.update(db, auth, params.id, await readJsonBody(req)),
    STAFF
  );

  router.put(
    '/api/v1/users/:id',
    async ({ db, auth, params, req }) =>
      staffService.update(db, auth, params.id, await readJsonBody(req)),
    STAFF
  );

  router.patch(
    '/api/v1/users/:id/permissions',
    async ({ db, auth, params, req }) =>
      staffService.updatePermissions(db, auth, params.id, await readJsonBody(req)),
    STAFF
  );

  router.post(
    '/api/v1/users/:id/lock',
    async ({ db, auth, params, req }) =>
      staffService.lock(db, auth, params.id, await readJsonBody(req)),
    STAFF
  );

  router.post(
    '/api/v1/users/:id/unlock',
    ({ db, auth, params }) => staffService.unlock(db, auth, params.id),
    STAFF
  );

  router.post(
    '/api/v1/users/:id/reset-password',
    ({ db, auth, params }) => staffService.resetPassword(db, auth, params.id),
    STAFF
  );

  router.delete(
    '/api/v1/users/:id',
    ({ db, auth, params }) => staffService.remove(db, auth, params.id),
    STAFF
  );
};
