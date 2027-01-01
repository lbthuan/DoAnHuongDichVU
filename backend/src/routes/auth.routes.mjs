import { readJsonBody } from '../http/respond.mjs';
import * as authService from '../services/auth.service.mjs';

export const registerAuthRoutes = (router) => {
  router.post(
    '/api/auth/login',
    async ({ db, req }) => authService.login(db, await readJsonBody(req)),
    { public: true }
  );

  router.get('/api/auth/me', ({ db, auth }) => authService.me(db, auth), { permission: null });
  router.post(
    '/api/auth/activity',
    ({ db, auth }) => authService.recordActivity(db, auth),
    { permission: null }
  );

  router.get('/api/auth/profile', ({ db, auth }) => authService.profile(db, auth), {
    permission: null,
  });

  router.patch(
    '/api/auth/profile',
    async ({ db, auth, req }) => authService.updateProfile(db, auth, await readJsonBody(req)),
    { permission: null }
  );

  router.post(
    '/api/auth/change-password/code',
    async ({ db, auth, req }) =>
      authService.requestPasswordChangeCode(db, auth, await readJsonBody(req)),
    { permission: null }
  );

  router.post(
    '/api/auth/change-password',
    async ({ db, auth, req }) => authService.changePassword(db, auth, await readJsonBody(req)),
    { permission: null }
  );

  router.post(
    '/api/auth/forgot-password/code',
    async ({ db, req }) => authService.requestForgotPasswordCode(db, await readJsonBody(req)),
    { public: true }
  );

  router.post(
    '/api/auth/forgot-password',
    async ({ db, req }) => authService.resetForgotPassword(db, await readJsonBody(req)),
    { public: true }
  );

  // Danh sách chi nhánh cần cho mọi bộ lọc — chỉ cần đăng nhập, vẫn bị giới hạn
  // chi nhánh ở tầng service (effectiveBranchId). `?all=true` trả toàn bộ chi
  // nhánh cho bộ chọn chi nhánh nhận khi chuyển hàng.
  router.get(
    '/api/branches',
    ({ db, auth, query }) =>
      authService.branches(db, auth, query.branchId, {
        all: query.all === 'true' || query.all === '1',
      }),
    { permission: null }
  );
};
