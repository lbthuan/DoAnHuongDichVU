import { readJsonBody } from '../http/respond.mjs';
import * as notificationsService from '../services/notifications.service.mjs';

export const registerNotificationRoutes = (router) => {
  router.get('/api/notifications', ({ db, auth, query }) =>
    notificationsService.list(db, auth, query), { permission: null });
  router.patch('/api/notifications/read-all', ({ db, auth }) =>
    notificationsService.markAllRead(db, auth), { permission: null });
  // Xoá các thông báo đã chọn — body `{ "ids": ["n-…", …] }`.
  router.delete('/api/notifications', async ({ db, auth, req }) =>
    notificationsService.deleteMany(db, auth, await readJsonBody(req)), { permission: null });
  router.patch('/api/notifications/:id/read', ({ db, auth, params }) =>
    notificationsService.markRead(db, auth, params.id), { permission: null });
};
