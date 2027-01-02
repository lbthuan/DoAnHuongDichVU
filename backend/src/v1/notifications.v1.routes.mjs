/**
 * Identity Service v1 — Thông báo trong ứng dụng (bọc lại notificationsService).
 *
 * Giữ nguyên legacy `/api/notifications` cho mobile; các route v1 dùng cùng
 * service, chỉ cần đăng nhập (`permission: null`).
 *
 *   - GET    /api/v1/notifications              (danh sách + số chưa đọc)
 *   - PATCH  /api/v1/notifications/:id/read     (đánh dấu đã đọc)
 *   - PATCH  /api/v1/notifications/read-all     (đánh dấu tất cả đã đọc)
 *   - DELETE /api/v1/notifications              (xoá các thông báo đã chọn, body `{ ids }`)
 */
import { readJsonBody } from '../http/respond.mjs';
import * as notificationsService from '../services/notifications.service.mjs';

const NOTIFICATIONS = { permission: null };

export const registerNotificationsV1Routes = (router) => {
  router.get(
    '/api/v1/notifications',
    ({ db, auth, query }) => notificationsService.list(db, auth, query),
    NOTIFICATIONS
  );

  router.patch(
    '/api/v1/notifications/read-all',
    ({ db, auth }) => notificationsService.markAllRead(db, auth),
    NOTIFICATIONS
  );

  router.delete(
    '/api/v1/notifications',
    async ({ db, auth, req }) =>
      notificationsService.deleteMany(db, auth, await readJsonBody(req)),
    NOTIFICATIONS
  );

  router.patch(
    '/api/v1/notifications/:id/read',
    ({ db, auth, params }) => notificationsService.markRead(db, auth, params.id),
    NOTIFICATIONS
  );
};
