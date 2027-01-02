/**
 * Migration M9–M11: phiếu kiểm kê kho.
 * - `stock_audits`: phiếu kiểm kê (DRAFT → COUNTED → CLOSED, huỷ → CANCELLED).
 * - `stock_audit_items`: dòng mặt hàng, chụp tồn hệ thống và lưu số đếm thực tế.
 * Chạy lại nhiều lần không lỗi, không phá dữ liệu.
 */
export const ensureAuditsSchema = async (pool) => {
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.stock_audits', N'U') IS NULL
    BEGIN
      CREATE TABLE dbo.stock_audits (
        id                NVARCHAR(40)   NOT NULL CONSTRAINT PK_stock_audits PRIMARY KEY,
        branch_id         NVARCHAR(20)   NOT NULL,
        status            NVARCHAR(20)   NOT NULL CONSTRAINT DF_stock_audits_status DEFAULT N'DRAFT',
        note              NVARCHAR(500)  NULL,
        created_by_user_id NVARCHAR(20)  NULL,
        created_by_name   NVARCHAR(100)  NOT NULL,
        created_at        DATETIME2(0)   NOT NULL CONSTRAINT DF_stock_audits_created DEFAULT SYSUTCDATETIME(),
        closed_by_name    NVARCHAR(100)  NULL,
        closed_at         DATETIME2(0)   NULL,
        CONSTRAINT FK_stock_audits_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id),
        CONSTRAINT CK_stock_audits_status CHECK (status IN (N'DRAFT', N'COUNTED', N'CLOSED', N'CANCELLED'))
      );
    END;

    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.stock_audits') AND name = N'idx_stock_audits_branch_created')
      CREATE INDEX idx_stock_audits_branch_created ON dbo.stock_audits(branch_id, created_at DESC, id DESC);

    IF OBJECT_ID(N'dbo.stock_audit_items', N'U') IS NULL
    BEGIN
      CREATE TABLE dbo.stock_audit_items (
        audit_id         NVARCHAR(40)   NOT NULL,
        sku              NVARCHAR(20)   NOT NULL,
        product_name     NVARCHAR(200)  NOT NULL,
        unit             NVARCHAR(20)   NOT NULL,
        system_quantity  INT            NOT NULL,
        counted_quantity INT            NULL,
        difference       INT            NULL,
        CONSTRAINT PK_stock_audit_items PRIMARY KEY (audit_id, sku),
        CONSTRAINT FK_stock_audit_items_audit FOREIGN KEY (audit_id)
          REFERENCES dbo.stock_audits(id) ON DELETE CASCADE,
        CONSTRAINT FK_stock_audit_items_product FOREIGN KEY (sku) REFERENCES dbo.products(sku),
        CONSTRAINT CK_stock_audit_items_system CHECK (system_quantity >= 0),
        CONSTRAINT CK_stock_audit_items_counted CHECK (counted_quantity IS NULL OR counted_quantity >= 0)
      );
    END;
  `);
};
