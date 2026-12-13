import { badRequest, notFound } from '../utils/errors.mjs';
import {
  deleteNotificationsByIds,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../repositories/notifications.repository.mjs';

export const list = async (db, auth, query) => {
  const requestedLimit = Number(query.limit ?? 50);
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 100) {
    throw badRequest('Số lượng thông báo mỗi lần tải phải từ 1 đến 100.', {
      limit: 'Giá trị không hợp lệ',
    });
  }
  return { data: await listNotifications(db, auth.id, requestedLimit) };
};

export const markRead = async (db, auth, notificationId) => {
  const row = await markNotificationRead(db, auth.id, notificationId);
  if (!row) throw notFound('Không tìm thấy thông báo.');
  return { data: { id: row.id, isRead: true }, message: 'Đã đánh dấu đã đọc.' };
};

export const markAllRead = async (db, auth) => {
  const result = await markAllNotificationsRead(db, auth.id);
  return { data: { updated: result.changes }, message: 'Đã đánh dấu tất cả là đã đọc.' };
};

const MAX_DELETE_IDS = 100;

/** Xoá các thông báo người dùng đã chọn (1–100 mã, chỉ của chính tài khoản). */
export const deleteMany = async (db, auth, payload) => {
  const rawIds = Array.isArray(payload?.ids) ? payload.ids : [];
  const ids = [
    ...new Set(
      rawIds
        .filter((id) => typeof id === 'string')
        .map((id) => id.trim())
        .filter(Boolean)
    ),
  ];
  if (ids.length === 0 || ids.length > MAX_DELETE_IDS) {
    throw badRequest(`Chọn từ 1 đến ${MAX_DELETE_IDS} thông báo để xoá.`, {
      ids: 'Giá trị không hợp lệ',
    });
  }

  const removed = await deleteNotificationsByIds(db, auth.id, ids);
  return {
    data: { removed },
    message: removed > 0 ? `Đã xoá ${removed} thông báo.` : 'Không có thông báo nào để xoá.',
  };
};
