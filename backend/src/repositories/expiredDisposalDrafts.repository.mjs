/**
 * Repository nháp phiếu hủy hàng hết hạn: mỗi tài khoản có danh sách nháp riêng,
 * còn nguyên sau khi đăng xuất; chỉ mất khi người dùng xoá nháp hoặc ghi phiếu
 * hủy xong. Số lượng và ghi chú lưu dạng JSON ở `payload` (ảnh không lưu).
 */

const DRAFT_SELECT = `
  SELECT d.id, d.branch_id, d.sku, d.payload, d.updated_at,
         b.name AS branch_name, p.name AS product_name, p.unit
  FROM dbo.expired_disposal_drafts d
  JOIN dbo.branches b ON b.id = d.branch_id
  JOIN dbo.products p ON p.sku = d.sku
`;

const mapDraft = (row) => {
  const payload = row.payload ? JSON.parse(row.payload) : {};
  return {
    id: row.id,
    branchId: row.branch_id,
    branchName: row.branch_name,
    sku: row.sku,
    productName: row.product_name,
    unit: row.unit,
    quantity: Number(payload.quantity ?? 0),
    ...(payload.note ? { note: payload.note } : {}),
    updatedAt: row.updated_at,
  };
};

export const listDisposalDrafts = async (db, userId) =>
  (
    await db.all(
      `${DRAFT_SELECT} WHERE d.created_by_user_id = ? ORDER BY d.updated_at DESC, d.id DESC`,
      userId
    )
  ).map(mapDraft);

export const findDisposalDraft = async (db, draftId, userId) => {
  const row = await db.get(
    `${DRAFT_SELECT} WHERE d.id = ? AND d.created_by_user_id = ?`,
    draftId,
    userId
  );
  return row ? mapDraft(row) : null;
};

/** Lưu nháp: đã có (của đúng tài khoản) thì cập nhật, chưa có thì tạo mới. */
export const saveDisposalDraft = async (db, draft) => {
  const payload = JSON.stringify(draft.payload ?? {});
  const updated = await db.run(
    `UPDATE dbo.expired_disposal_drafts
     SET branch_id = ?, sku = ?, payload = ?, updated_at = SYSDATETIME()
     WHERE id = ? AND created_by_user_id = ?`,
    draft.branchId,
    draft.sku,
    payload,
    draft.id,
    draft.createdByUserId
  );

  if (updated.changes === 0) {
    await db.run(
      `INSERT INTO dbo.expired_disposal_drafts
         (id, branch_id, sku, created_by_user_id, payload, updated_at)
       VALUES (?, ?, ?, ?, ?, SYSDATETIME())`,
      draft.id,
      draft.branchId,
      draft.sku,
      draft.createdByUserId,
      payload
    );
  }

  return findDisposalDraft(db, draft.id, draft.createdByUserId);
};

export const deleteDisposalDraft = async (db, draftId, userId) =>
  (await db.run(
    'DELETE FROM dbo.expired_disposal_drafts WHERE id = ? AND created_by_user_id = ?',
    draftId,
    userId
  )).changes;
