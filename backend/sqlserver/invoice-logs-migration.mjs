/**
 * Migration: bảng log đồng bộ hoá đơn điện tử & idempotency_keys (Integration Service).
 * Chạy lại nhiều lần không lỗi, không phá dữ liệu.
 */
export const ensureInvoiceLogsSchema = async (pool) => {
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.invoice_sync_logs', N'U') IS NULL
    BEGIN
      CREATE TABLE dbo.invoice_sync_logs (
        id              NVARCHAR(40)  NOT NULL CONSTRAINT PK_invoice_sync_logs PRIMARY KEY,
        idempotency_key NVARCHAR(64)  NULL,
        order_id        NVARCHAR(40)  NULL,
        trace_id        NVARCHAR(40)  NOT NULL,
        status          NVARCHAR(20)  NOT NULL,
        invoice_id      NVARCHAR(40)  NULL,
        tax_code        NVARCHAR(20)  NULL,
        total_amount    INT           NULL,
        item_count      INT           NOT NULL CONSTRAINT DF_invoice_logs_items DEFAULT 0,
        request_xml     NVARCHAR(MAX) NULL,
        response_xml    NVARCHAR(MAX) NULL,
        error_message   NVARCHAR(400) NULL,
        retry_count     INT           NOT NULL CONSTRAINT DF_invoice_logs_retry DEFAULT 0,
        created_at      DATETIME2(0)  NOT NULL CONSTRAINT DF_invoice_logs_created DEFAULT SYSUTCDATETIME(),
        CONSTRAINT CK_invoice_logs_status CHECK (status IN (N'SYNCED', N'FAILED'))
      );
    END;

    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.invoice_sync_logs') AND name = N'idx_invoice_sync_logs_created')
      CREATE INDEX idx_invoice_sync_logs_created ON dbo.invoice_sync_logs(created_at DESC, id DESC);
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.invoice_sync_logs') AND name = N'idx_invoice_sync_logs_idem')
      CREATE INDEX idx_invoice_sync_logs_idem ON dbo.invoice_sync_logs(idempotency_key, status);
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.invoice_sync_logs') AND name = N'ux_invoice_sync_logs_synced')
    BEGIN
      ;WITH dup AS (
        SELECT id,
               ROW_NUMBER() OVER (PARTITION BY idempotency_key ORDER BY created_at DESC, id DESC) AS rn
        FROM dbo.invoice_sync_logs
        WHERE idempotency_key IS NOT NULL AND status = N'SYNCED'
      )
      DELETE FROM dup WHERE rn > 1;

      CREATE UNIQUE INDEX ux_invoice_sync_logs_synced
        ON dbo.invoice_sync_logs(idempotency_key)
        WHERE idempotency_key IS NOT NULL AND status = N'SYNCED';
    END;

    IF OBJECT_ID(N'dbo.idempotency_keys', N'U') IS NULL
    BEGIN
      CREATE TABLE dbo.idempotency_keys (
        id               NVARCHAR(40)  NOT NULL CONSTRAINT PK_idempotency_keys PRIMARY KEY,
        [key]            NVARCHAR(64)  NOT NULL,
        service_name     NVARCHAR(50)  NOT NULL,
        request_hash     NVARCHAR(64)  NOT NULL,
        response_status  INT           NULL,
        response_payload NVARCHAR(MAX) NULL,
        status           NVARCHAR(20)  NOT NULL,
        expires_at       DATETIME2(0)  NOT NULL,
        created_at       DATETIME2(0)  NOT NULL CONSTRAINT DF_idempotency_created DEFAULT SYSUTCDATETIME(),
        CONSTRAINT UQ_idempotency_key_service UNIQUE ([key], service_name),
        CONSTRAINT CK_idempotency_status CHECK (status IN (N'PROCESSING', N'SUCCESS', N'FAILED'))
      );
      CREATE INDEX idx_idempotency_expires ON dbo.idempotency_keys(expires_at, status);
    END;
  `);
};
