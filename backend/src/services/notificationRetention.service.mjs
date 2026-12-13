/**
 * Dọn dẹp thông báo tự động: xoá thông báo **đã đọc** quá hạn lưu của từng loại
 * (xem `config.notificationRetentionDays`). Không hỏi người dùng, không tạo thông
 * báo mới; thông báo **chưa đọc** không bao giờ bị xoá.
 */
import { config } from '../config.mjs';
import { purgeReadNotifications } from '../repositories/notifications.repository.mjs';

const BATCH_SIZE = 500;
const MAX_BATCHES = 20;

/** Chạy tối đa `MAX_BATCHES` lượt để tác vụ nền không giữ kết nối quá lâu. */
export const purgeExpiredNotifications = async (db) => {
  let removed = 0;

  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const changes = await purgeReadNotifications(
      db,
      config.notificationRetentionDays,
      BATCH_SIZE
    );
    removed += changes;
    if (changes < BATCH_SIZE) break;
  }

  return { removed };
};
