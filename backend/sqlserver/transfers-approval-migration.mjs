/**
 * Migration M12: duyệt / từ chối phiếu chuyển kho.
 * - Thêm cột `stock_transfers.reject_reason` (lý do từ chối).
 * - Mở rộng CHECK `CK_transfers_status` thêm `APPROVED`, `REJECTED`.
 * Chạy lại nhiều lần không lỗi, không phá dữ liệu.
 */
export const ensureTransfersApprovalSchema = async (pool) => {
  await pool.request().query(`
    IF COL_LENGTH(N'dbo.stock_transfers', N'reject_reason') IS NULL
      ALTER TABLE dbo.stock_transfers ADD reject_reason NVARCHAR(300) NULL;

    IF EXISTS (
      SELECT 1 FROM sys.check_constraints
      WHERE parent_object_id = OBJECT_ID(N'dbo.stock_transfers')
        AND name = N'CK_transfers_status'
        AND definition NOT LIKE N'%APPROVED%'
    )
      ALTER TABLE dbo.stock_transfers DROP CONSTRAINT CK_transfers_status;

    IF NOT EXISTS (
      SELECT 1 FROM sys.check_constraints
      WHERE parent_object_id = OBJECT_ID(N'dbo.stock_transfers')
        AND name = N'CK_transfers_status'
    )
      ALTER TABLE dbo.stock_transfers ADD CONSTRAINT CK_transfers_status
        CHECK (status IN (N'PENDING', N'APPROVED', N'RECEIVED', N'SHORTAGE', N'CANCELLED', N'REJECTED'));
  `);
};
