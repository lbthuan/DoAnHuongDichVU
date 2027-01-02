import { newId } from '../utils/ids.mjs';
import { callInternalService } from '../v1/httpClient.mjs';
import { isSeparatedSoaDb } from '../v1/crossServiceLookup.mjs';

const mapNotification = (row) => ({
  id: row.id,
  type: row.type,
  title: row.title,
  message: row.message,
  ...(row.target_path ? { targetPath: row.target_path } : {}),
  ...(row.entity_type ? { entityType: row.entity_type } : {}),
  ...(row.entity_id ? { entityId: row.entity_id } : {}),
  isRead: !!row.is_read,
  ...(row.read_at ? { readAt: row.read_at } : {}),
  createdAt: row.created_at,
});

export const insertNotification = async (db, userId, notification) =>
  db.run(
    `IF NOT EXISTS (
       SELECT 1 FROM notifications WHERE recipient_user_id = ? AND idempotency_key = ?
     )
     INSERT INTO notifications
       (id, recipient_user_id, type, title, message, target_path,
        entity_type, entity_id, idempotency_key, is_read, read_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, SYSUTCDATETIME())`,
    userId,
    notification.idempotencyKey,
    newId('n'),
    userId,
    notification.type,
    notification.title,
    notification.message,
    notification.targetPath ?? null,
    notification.entityType ?? null,
    notification.entityId ?? null,
    notification.idempotencyKey
  );

export const notifyAccount = async (db, userId, notification) => {
  const account = await db.get(
    'SELECT staff_id FROM dbo.accounts WHERE user_id = ?',
    userId
  );
  const recipients = [{ user_id: userId }];
  if (account?.staff_id) {
    recipients.push(
      ...(await db.all(
        "SELECT user_id FROM dbo.accounts WHERE role = N'ADMIN' AND staff_id IS NULL"
      ))
    );
  }

  for (const recipient of recipients) {
    const isAdminCopy = recipient.user_id !== userId;
    await insertNotification(
      db,
      recipient.user_id,
      isAdminCopy && notification.adminCopy
        ? { ...notification, ...notification.adminCopy }
        : notification
    );
  }
  return recipients.length;
};

export const listNotifications = async (db, userId, limit) => {
  const rows = await db.all(
    `SELECT TOP (?) id, type, title, message, target_path, entity_type, entity_id,
       is_read, read_at, created_at
     FROM dbo.notifications
     WHERE recipient_user_id = ?
     ORDER BY created_at DESC, id DESC`,
    limit,
    userId
  );
  const count = await db.get(
    'SELECT COUNT(*) AS total FROM dbo.notifications WHERE recipient_user_id = ? AND is_read = 0',
    userId
  );
  return { items: rows.map(mapNotification), unreadCount: Number(count?.total ?? 0) };
};

export const markNotificationRead = async (db, userId, notificationId) => {
  await db.run(
    `UPDATE dbo.notifications
     SET is_read = 1, read_at = COALESCE(read_at, SYSUTCDATETIME())
     WHERE id = ? AND recipient_user_id = ?`,
    notificationId,
    userId
  );
  return db.get(
    'SELECT id FROM dbo.notifications WHERE id = ? AND recipient_user_id = ?',
    notificationId,
    userId
  );
};

export const markAllNotificationsRead = async (db, userId) =>
  db.run(
    `UPDATE dbo.notifications SET is_read = 1, read_at = SYSUTCDATETIME()
     WHERE recipient_user_id = ? AND is_read = 0`,
    userId
  );

/** Xoá đúng các thông báo được chọn, chỉ trong tài khoản đang đăng nhập. */
export const deleteNotificationsByIds = async (db, userId, ids) => {
  const placeholders = ids.map(() => '?').join(', ');
  return (
    await db.run(
      `DELETE FROM dbo.notifications WHERE recipient_user_id = ? AND id IN (${placeholders})`,
      userId,
      ...ids
    )
  ).changes;
};

/**
 * Xoá thông báo đã đọc quá hạn lưu. `retention` là map `{ LOẠI: số ngày }`;
 * loại không có trong map không bị xoá. Chỉ xoá tối đa `batchSize` dòng mỗi lượt.
 */
export const purgeReadNotifications = async (db, retention, batchSize) => {
  const entries = Object.entries(retention);
  if (entries.length === 0) return 0;

  const conditions = entries
    .map(() => '(type = ? AND read_at < DATEADD(DAY, -?, SYSUTCDATETIME()))')
    .join(' OR ');
  const values = entries.flatMap(([type, days]) => [type, days]);

  const result = await db.run(
    `DELETE TOP (?) FROM dbo.notifications
     WHERE is_read = 1 AND read_at IS NOT NULL AND (${conditions})`,
    batchSize,
    ...values
  );
  return result.changes;
};
/** Fan-out một sự kiện tới nhân viên đang hoạt động thuộc các chi nhánh liên quan. */
export const notifyBranchMembers = async (db, branchIds, notification) => {
  if (isSeparatedSoaDb(db, 'StoreIdentityDB')) {
    const res = await callInternalService({
      service: 'identity',
      method: 'POST',
      path: '/internal/notifications/dispatch',
      body: { mode: 'branchMembers', branchIds, notification },
      caller: db?.databaseName || 'internal',
    });
    return Number(res?.count ?? 0);
  }
  const scopedBranchIds = [...new Set(branchIds.filter(Boolean))];
  if (scopedBranchIds.length === 0) return 0;

  const placeholders = scopedBranchIds.map(() => '?').join(', ');
  const recipients = await db.all(
    `SELECT DISTINCT a.user_id
     FROM accounts a
     JOIN staff s ON s.id = a.staff_id
     WHERE s.status = N'ACTIVE' AND s.deleted_at IS NULL
       AND (
         s.branch_id IN (${placeholders})
         OR EXISTS (
           SELECT 1 FROM staff_branch_assignments assignment
           WHERE assignment.staff_id = s.id
             AND assignment.branch_id IN (${placeholders})
         )
       )
     UNION
     SELECT user_id FROM accounts WHERE role = N'ADMIN' AND staff_id IS NULL`,
    ...scopedBranchIds,
    ...scopedBranchIds
  );

  for (const recipient of recipients) {
    const key = `${notification.entityId}:${notification.eventKey}`;
    await insertNotification(db, recipient.user_id, {
      ...notification,
      idempotencyKey: key,
    });
  }
  return recipients.length;
};

/** Gửi cảnh báo hạn dùng cho nhân viên chi nhánh và Admin hệ thống. */
export const notifyBranchMembersAndAdmins = async (db, branchId, notification) => {
  if (isSeparatedSoaDb(db, 'StoreIdentityDB')) {
    const res = await callInternalService({
      service: 'identity',
      method: 'POST',
      path: '/internal/notifications/dispatch',
      body: { mode: 'branchMembersAndAdmins', branchId, notification },
      caller: db?.databaseName || 'internal',
    });
    return Number(res?.count ?? 0);
  }
  const recipients = await db.all(
    `SELECT DISTINCT a.user_id
     FROM accounts a
     JOIN staff s ON s.id = a.staff_id
     WHERE s.status = N'ACTIVE' AND s.deleted_at IS NULL
       AND (
         s.branch_id = ?
         OR EXISTS (
           SELECT 1 FROM staff_branch_assignments assignment
           WHERE assignment.staff_id = s.id AND assignment.branch_id = ?
         )
       )
     UNION
     SELECT user_id FROM accounts WHERE role = N'ADMIN' AND staff_id IS NULL`,
    branchId,
    branchId
  );

  for (const recipient of recipients) {
    await insertNotification(db, recipient.user_id, notification);
  }
  return recipients.length;
};
