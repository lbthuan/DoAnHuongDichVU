/**
 * Repository nháp phiếu nhập: mỗi tài khoản có danh sách nháp riêng, còn nguyên
 * sau khi đăng xuất; chỉ mất khi người dùng xoá nháp hoặc lưu phiếu nhập xong.
 * Phần nội dung form (người nhận, ghi chú, dòng hàng) lưu dạng JSON ở `payload`.
 */

const DRAFT_COLUMNS = `id, code, branch_id, created_by_user_id, created_by_name, payload, updated_at`;

const mapDraft = (row) => ({
  ...(row.payload ? JSON.parse(row.payload) : {}),
  id: row.id,
  code: row.code,
  branchId: row.branch_id,
  createdByName: row.created_by_name,
  updatedAt: row.updated_at,
});

export const listDrafts = async (db, userId) =>
  (
    await db.all(
      `SELECT ${DRAFT_COLUMNS}
       FROM dbo.purchase_drafts
       WHERE created_by_user_id = ?
       ORDER BY updated_at DESC, id DESC`,
      userId
    )
  ).map(mapDraft);

export const findDraft = async (db, draftId, userId) => {
  const row = await db.get(
    `SELECT ${DRAFT_COLUMNS}
     FROM dbo.purchase_drafts
     WHERE id = ? AND created_by_user_id = ?`,
    draftId,
    userId
  );
  return row ? mapDraft(row) : null;
};

/** Lưu nháp: đã có (của đúng tài khoản) thì cập nhật, chưa có thì tạo mới. */
export const saveDraft = async (db, draft) => {
  const payload = JSON.stringify(draft.payload ?? {});
  const updated = await db.run(
    `UPDATE dbo.purchase_drafts
     SET code = ?, branch_id = ?, payload = ?, updated_at = SYSUTCDATETIME()
     WHERE id = ? AND created_by_user_id = ?`,
    draft.code,
    draft.branchId,
    payload,
    draft.id,
    draft.createdByUserId
  );

  if (updated.changes === 0) {
    await db.run(
      `INSERT INTO dbo.purchase_drafts
         (id, code, branch_id, created_by_user_id, created_by_name, payload, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, SYSUTCDATETIME())`,
      draft.id,
      draft.code,
      draft.branchId,
      draft.createdByUserId,
      draft.createdByName,
      payload
    );
  }

  return findDraft(db, draft.id, draft.createdByUserId);
};

export const deleteDraft = async (db, draftId, userId) =>
  (await db.run(
    'DELETE FROM dbo.purchase_drafts WHERE id = ? AND created_by_user_id = ?',
    draftId,
    userId
  )).changes;

/** Xoá nháp khi phiếu nhập cùng mã đã lưu xong (hoàn tất). */
export const deleteDraftsByCode = async (db, userId, code) =>
  (await db.run(
    'DELETE FROM dbo.purchase_drafts WHERE created_by_user_id = ? AND code = ?',
    userId,
    code
  )).changes;
