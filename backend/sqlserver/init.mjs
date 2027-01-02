/**
 * Khởi tạo CSDL SQL Server (database StoreApp):
 *   npm run db:init    → tạo schema + seed khi chưa có bảng products, rồi áp dụng migration
 *   npm run db:reset   → tạo lại toàn bộ từ sqlserver/schema.sql + seed.sql
 *
 * Có thể chạy trực tiếp bằng SSMS / sqlcmd với 2 file .sql tương ứng.
 */
import fs from 'node:fs';
import sql from 'mssql';
import { config } from '../src/config.mjs';
import { closeDatabase, getPool } from '../src/db/connection.mjs';
import { ensurePosAndLoyaltySchema } from './pos-loyalty-migration.mjs';
import { ensureCategoriesSchema } from './categories-migration.mjs';
import { ensureTransfersApprovalSchema } from './transfers-approval-migration.mjs';
import { ensureAuditsSchema } from './audits-migration.mjs';
import { ensureInvoiceLogsSchema } from './invoice-logs-migration.mjs';

const reset = process.argv.includes('--reset');
const waitReady = process.argv.includes('--wait') || process.env.SQL_WAIT_READY === 'true';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ensureDatabaseExists = async () => {
  const maxAttempts = waitReady ? 30 : 1;
  const masterConfig = {
    server: config.sql.server,
    port: config.sql.port,
    database: 'master',
    user: config.sql.user || undefined,
    password: config.sql.password || undefined,
    options: {
      useUTC: true,
      encrypt: config.sql.encrypt,
      trustServerCertificate: config.sql.trustServerCertificate,
      enableArithAbort: true,
    },
    connectionTimeout: 10_000,
    requestTimeout: 30_000,
  };

  let masterPool = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      masterPool = await new sql.ConnectionPool(masterConfig).connect();
      break;
    } catch (err) {
      if (!waitReady) {
        console.warn(`[db:init] Không thể truy cập master để kiểm tra DB (${err.message}). Thử kết nối thẳng ${config.sql.database}...`);
        return;
      }
      if (attempt === maxAttempts) {
        throw err;
      }
      console.log(`[db:init] Đang chờ SQL Server ${config.sql.server}:${config.sql.port} sẵn sàng (${attempt}/${maxAttempts})...`);
      await sleep(2000);
    }
  }

  try {
    await masterPool
      .request()
      .input('dbName', sql.NVarChar(128), config.sql.database)
      .query(`
        IF DB_ID(@dbName) IS NULL
        BEGIN
          DECLARE @sql NVARCHAR(MAX) = N'CREATE DATABASE [' + REPLACE(@dbName, N']', N']]') + N']';
          EXEC(@sql);
        END;
      `);
    console.log(`[db:init] Database "${config.sql.database}" đã sẵn sàng.`);
  } finally {
    await masterPool.close().catch(() => {});
  }
};

await ensureDatabaseExists();
const pool = await getPool();

/** Chạy file .sql theo từng batch ngăn bởi GO (giống sqlcmd). */
const runScript = async (file) => {
  const batches = fs
    .readFileSync(file, 'utf8')
    .split(/^\s*GO\s*$/gim)
    .map((batch) => batch.trim())
    .filter(Boolean);

  for (const batch of batches) {
    await pool.request().batch(batch);
  }
};

const tableExists = async (name) => {
  const result = await pool
    .request()
    .input('name', name)
    .query('SELECT 1 AS ok FROM sys.tables WHERE name = @name');
  return result.recordset.length > 0;
};

const count = async (table) => {
  const result = await pool.request().query(`SELECT COUNT(*) AS total FROM dbo.${table}`);
  return result.recordset[0].total;
};

const ensureImportPriceColumn = async () => {
  const result = await pool
    .request()
    .query(
      `SELECT 1 AS exists_column
       FROM sys.columns
       WHERE object_id = OBJECT_ID(N'dbo.stock_transfer_items')
         AND name = N'import_price'`
    );
  if (result.recordset.length === 0) {
    await pool
      .request()
      .query('ALTER TABLE dbo.stock_transfer_items ADD import_price INT NULL');
  }
};

const ensureExpiryDateColumn = async () => {
  const result = await pool.request().query(
    `SELECT 1 AS exists_column FROM sys.columns
     WHERE object_id = OBJECT_ID(N'dbo.stock_transfer_items') AND name = N'expiry_date'`
  );
  if (result.recordset.length === 0) {
    await pool.request().query('ALTER TABLE dbo.stock_transfer_items ADD expiry_date DATE NULL');
  }
};

const ensureCostPriceColumn = async () => {
  const result = await pool
    .request()
    .query(
      `SELECT 1 AS exists_column
       FROM sys.columns
       WHERE object_id = OBJECT_ID(N'dbo.products')
         AND name = N'cost_price'`
    );
  if (result.recordset.length === 0) {
    await pool.request().query('ALTER TABLE dbo.products ADD cost_price INT NULL');
  }
  const costConstraint = await pool
    .request()
    .query(
      `SELECT 1 AS exists_constraint
       FROM sys.check_constraints
       WHERE parent_object_id = OBJECT_ID(N'dbo.products')
         AND name = N'CK_products_cost_price'`
    );
  if (costConstraint.recordset.length === 0) {
    await pool
      .request()
      .query(
        'ALTER TABLE dbo.products ADD CONSTRAINT CK_products_cost_price CHECK (cost_price IS NULL OR cost_price >= 0)'
      );
  }
  await pool.request().query(`
    UPDATE p
    SET cost_price = COALESCE(
      latest_import.import_price,
      CAST(ROUND(p.price * 0.65 / 1000.0, 0) * 1000 AS INT)
    )
    FROM dbo.products p
    OUTER APPLY (
      SELECT TOP 1 sti.import_price
      FROM dbo.stock_transfer_items sti
      JOIN dbo.stock_transfers st ON st.id = sti.transfer_id
      JOIN dbo.inventory i ON i.id = sti.item_id
      WHERE i.sku = p.sku
        AND sti.import_price IS NOT NULL
        AND st.type = N'IMPORT'
        AND st.status = N'RECEIVED'
      ORDER BY st.created_at DESC, sti.id DESC, st.id DESC
    ) latest_import
    WHERE p.cost_price IS NULL
  `);
};

const ensureProductDescriptionColumns = async () => {
  await pool.request().query(`
    IF COL_LENGTH(N'dbo.products', N'capacity_weight') IS NULL
      ALTER TABLE dbo.products ADD capacity_weight NVARCHAR(80) NULL;
    IF COL_LENGTH(N'dbo.products', N'appearance_description') IS NULL
      ALTER TABLE dbo.products ADD appearance_description NVARCHAR(300) NULL;
    IF COL_LENGTH(N'dbo.products', N'image_mime_type') IS NULL
      ALTER TABLE dbo.products ADD image_mime_type NVARCHAR(50) NULL;
    IF COL_LENGTH(N'dbo.products', N'image_base64') IS NULL
      ALTER TABLE dbo.products ADD image_base64 NVARCHAR(MAX) NULL;
  `);
};

const ensureCitizenIdColumn = async () => {
  const result = await pool.request().query(
    `SELECT 1 AS exists_column FROM sys.columns
     WHERE object_id = OBJECT_ID(N'dbo.staff') AND name = N'citizen_id'`
  );
  if (result.recordset.length === 0) {
    await pool.request().query('ALTER TABLE dbo.staff ADD citizen_id NVARCHAR(12) NULL');
  }
};

const ensureStaffBranchAssignments = async () => {
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.staff_branch_assignments', N'U') IS NULL
    BEGIN
      CREATE TABLE dbo.staff_branch_assignments (
        staff_id NVARCHAR(20) NOT NULL,
        branch_id NVARCHAR(20) NOT NULL,
        CONSTRAINT PK_staff_branch_assignments PRIMARY KEY (staff_id, branch_id),
        CONSTRAINT FK_staff_branch_assignments_staff FOREIGN KEY (staff_id)
          REFERENCES dbo.staff(id) ON DELETE CASCADE,
        CONSTRAINT FK_staff_branch_assignments_branch FOREIGN KEY (branch_id)
          REFERENCES dbo.branches(id)
      );
      CREATE INDEX idx_staff_branch_assignments_branch
        ON dbo.staff_branch_assignments(branch_id, staff_id);
    END;

    INSERT INTO dbo.staff_branch_assignments (staff_id, branch_id)
    SELECT s.id, s.branch_id
    FROM dbo.staff s
    WHERE NOT EXISTS (
      SELECT 1 FROM dbo.staff_branch_assignments a WHERE a.staff_id = s.id
    );
  `);
};

const ensureStaffAppActivity = async () => {
  await pool.request().query(`
    IF COL_LENGTH(N'dbo.staff', N'last_active_at') IS NULL
      ALTER TABLE dbo.staff ADD last_active_at DATETIME2(0) NULL;
  `);
};

/** Bổ sung bảng thông báo cho database đã tạo từ schema cũ, không reset dữ liệu. */
const ensureNotificationsTable = async () => {
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.notifications', N'U') IS NULL
    BEGIN
      CREATE TABLE dbo.notifications (
        id NVARCHAR(40) NOT NULL CONSTRAINT PK_notifications PRIMARY KEY,
        recipient_user_id NVARCHAR(20) NOT NULL,
        type NVARCHAR(30) NOT NULL,
        title NVARCHAR(150) NOT NULL,
        message NVARCHAR(500) NOT NULL,
        target_path NVARCHAR(300) NULL,
        entity_type NVARCHAR(30) NULL,
        entity_id NVARCHAR(40) NULL,
        idempotency_key NVARCHAR(100) NULL,
        is_read BIT NOT NULL CONSTRAINT DF_notifications_is_read DEFAULT 0,
        read_at DATETIME2(0) NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_notifications_created DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_notifications_recipient FOREIGN KEY (recipient_user_id)
          REFERENCES dbo.accounts(user_id) ON DELETE CASCADE,
        CONSTRAINT CK_notifications_read CHECK (
          (is_read = 0 AND read_at IS NULL) OR (is_read = 1 AND read_at IS NOT NULL)
        )
      );
    END;

    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.notifications') AND name = N'idx_notifications_recipient_created')
      CREATE INDEX idx_notifications_recipient_created ON dbo.notifications(recipient_user_id, created_at DESC, id DESC);
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.notifications') AND name = N'idx_notifications_recipient_unread')
      CREATE INDEX idx_notifications_recipient_unread ON dbo.notifications(recipient_user_id, is_read, created_at DESC);
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.notifications') AND name = N'ux_notifications_recipient_idempotency')
      CREATE UNIQUE INDEX ux_notifications_recipient_idempotency
        ON dbo.notifications(recipient_user_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL;
  `);
};

/** Bỏ bảng phiếu dọn dẹp của bản cũ — đã thay bằng hạn lưu tự động. */
const dropCleanupTables = async () => {
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.cleanup_request_items', N'U') IS NOT NULL
      DROP TABLE dbo.cleanup_request_items;
    IF OBJECT_ID(N'dbo.cleanup_requests', N'U') IS NOT NULL
      DROP TABLE dbo.cleanup_requests;
    DELETE FROM dbo.notifications WHERE type = N'CLEANUP';
  `);
};

/** Bổ sung bảng nháp phiếu nhập cho database đã tạo từ schema cũ, không reset dữ liệu. */
const ensurePurchaseDraftsTable = async () => {
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.purchase_drafts', N'U') IS NULL
    BEGIN
      CREATE TABLE dbo.purchase_drafts (
        id                NVARCHAR(40)  NOT NULL CONSTRAINT PK_purchase_drafts PRIMARY KEY,
        code              NVARCHAR(30)  NOT NULL,
        branch_id         NVARCHAR(20)  NOT NULL,
        created_by_user_id NVARCHAR(20) NOT NULL,
        created_by_name   NVARCHAR(100) NOT NULL,
        payload           NVARCHAR(MAX) NOT NULL,
        updated_at        DATETIME2(0)  NOT NULL CONSTRAINT DF_purchase_drafts_updated DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_purchase_drafts_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id),
        CONSTRAINT FK_purchase_drafts_owner FOREIGN KEY (created_by_user_id)
          REFERENCES dbo.accounts(user_id) ON DELETE CASCADE
      );
    END;

    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.purchase_drafts') AND name = N'idx_purchase_drafts_owner')
      CREATE INDEX idx_purchase_drafts_owner
        ON dbo.purchase_drafts(created_by_user_id, updated_at DESC);
  `);
};

/** Tá»“n theo lÃ´ vÃ  phiáº¿u hÃ ng háº¿t háº¡n; dá»¯ liá»‡u kho cÅ© Ä‘Æ°á»£c giÃ½ nguyÃªn trong lÃ´ khÃ´ng rÃµ háº¡n. */
const ensureExpiryDisposalTables = async () => {
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.inventory_lots', N'U') IS NULL
    BEGIN
      CREATE TABLE dbo.inventory_lots (
        id NVARCHAR(40) NOT NULL CONSTRAINT PK_inventory_lots PRIMARY KEY,
        branch_id NVARCHAR(20) NOT NULL,
        sku NVARCHAR(20) NOT NULL,
        source_transfer_id NVARCHAR(20) NULL,
        received_quantity INT NOT NULL,
        remaining_quantity INT NOT NULL,
        expiry_date DATE NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_inventory_lots_created DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_inventory_lots_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id),
        CONSTRAINT FK_inventory_lots_product FOREIGN KEY (sku) REFERENCES dbo.products(sku),
        CONSTRAINT FK_inventory_lots_receipt FOREIGN KEY (source_transfer_id) REFERENCES dbo.stock_transfers(id),
        CONSTRAINT CK_inventory_lots_received CHECK (received_quantity > 0),
        CONSTRAINT CK_inventory_lots_remaining CHECK (remaining_quantity >= 0 AND remaining_quantity <= received_quantity)
      );
    END;
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.inventory_lots') AND name = N'idx_inventory_lots_expiry')
      CREATE INDEX idx_inventory_lots_expiry ON dbo.inventory_lots(branch_id, sku, expiry_date, remaining_quantity);

    IF OBJECT_ID(N'dbo.expired_disposals', N'U') IS NULL
    BEGIN
      CREATE TABLE dbo.expired_disposals (
        id NVARCHAR(40) NOT NULL CONSTRAINT PK_expired_disposals PRIMARY KEY,
        code NVARCHAR(40) NOT NULL CONSTRAINT UQ_expired_disposals_code UNIQUE,
        branch_id NVARCHAR(20) NOT NULL,
        lot_id NVARCHAR(40) NULL,
        sku NVARCHAR(20) NOT NULL,
        product_name NVARCHAR(200) NOT NULL,
        quantity INT NOT NULL,
        unit NVARCHAR(20) NOT NULL,
        expiry_date DATE NULL,
        reason NVARCHAR(30) NOT NULL CONSTRAINT DF_expired_disposals_reason DEFAULT N'EXPIRED',
        note NVARCHAR(500) NULL,
        created_by_user_id NVARCHAR(20) NOT NULL,
        created_by_name NVARCHAR(100) NOT NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_expired_disposals_created DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_expired_disposals_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id),
        CONSTRAINT FK_expired_disposals_lot FOREIGN KEY (lot_id) REFERENCES dbo.inventory_lots(id),
        CONSTRAINT FK_expired_disposals_product FOREIGN KEY (sku) REFERENCES dbo.products(sku),
        CONSTRAINT FK_expired_disposals_account FOREIGN KEY (created_by_user_id) REFERENCES dbo.accounts(user_id),
        CONSTRAINT CK_expired_disposals_quantity CHECK (quantity > 0),
        CONSTRAINT CK_expired_disposals_reason CHECK (reason = N'EXPIRED')
      );
    END;
    -- Hủy theo số lượng không cần chọn lô: lot_id và expiry_date cho phép NULL.
    IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.expired_disposals')
               AND name = N'lot_id' AND is_nullable = 0)
      ALTER TABLE dbo.expired_disposals ALTER COLUMN lot_id NVARCHAR(40) NULL;
    IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.expired_disposals')
               AND name = N'expiry_date' AND is_nullable = 0)
      ALTER TABLE dbo.expired_disposals ALTER COLUMN expiry_date DATE NULL;

    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.expired_disposals') AND name = N'idx_expired_disposals_branch_created')
      CREATE INDEX idx_expired_disposals_branch_created ON dbo.expired_disposals(branch_id, created_at DESC, id DESC);

    IF OBJECT_ID(N'dbo.expired_disposal_evidence', N'U') IS NULL
    BEGIN
      CREATE TABLE dbo.expired_disposal_evidence (
        id NVARCHAR(40) NOT NULL CONSTRAINT PK_expired_disposal_evidence PRIMARY KEY,
        disposal_id NVARCHAR(40) NOT NULL,
        file_name NVARCHAR(200) NOT NULL,
        mime_type NVARCHAR(50) NOT NULL,
        data_base64 NVARCHAR(MAX) NOT NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_expired_disposal_evidence_created DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_expired_disposal_evidence_disposal FOREIGN KEY (disposal_id)
          REFERENCES dbo.expired_disposals(id) ON DELETE CASCADE
      );
    END;
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.expired_disposal_evidence') AND name = N'idx_expired_disposal_evidence_disposal')
      CREATE INDEX idx_expired_disposal_evidence_disposal ON dbo.expired_disposal_evidence(disposal_id);

    IF OBJECT_ID(N'dbo.expired_disposal_drafts', N'U') IS NULL
    BEGIN
      CREATE TABLE dbo.expired_disposal_drafts (
        id NVARCHAR(40) NOT NULL CONSTRAINT PK_expired_disposal_drafts PRIMARY KEY,
        branch_id NVARCHAR(20) NOT NULL,
        sku NVARCHAR(20) NOT NULL,
        created_by_user_id NVARCHAR(20) NOT NULL,
        payload NVARCHAR(MAX) NOT NULL,
        updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_expired_disposal_drafts_updated DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_expired_disposal_drafts_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id),
        CONSTRAINT FK_expired_disposal_drafts_product FOREIGN KEY (sku) REFERENCES dbo.products(sku),
        CONSTRAINT FK_expired_disposal_drafts_account FOREIGN KEY (created_by_user_id)
          REFERENCES dbo.accounts(user_id) ON DELETE CASCADE
      );
    END;
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.expired_disposal_drafts') AND name = N'idx_expired_disposal_drafts_user')
      CREATE INDEX idx_expired_disposal_drafts_user ON dbo.expired_disposal_drafts(created_by_user_id, updated_at DESC);

    -- Sá»‘ dÆ° kho cÅ© khÃ´ng thá»ƒ phÃ¢n bá»• chÃ­nh xÃ¡c vÃ o cÃ¡c hÃ³a Ä‘Æ¡n/lÃ´ cá»§a lá»‹ch sá»­;
    -- ghi thÃ nh lÃ´ khÃ´ng rÃµ háº¡n, chá»‰ cÃ¡c láº§n nháº­p sau migration má»›i Ä‘Æ°á»£c gÃ¡n háº¡n dÃ¹ng.
    INSERT INTO dbo.inventory_lots (id, branch_id, sku, received_quantity, remaining_quantity, expiry_date)
    SELECT CONCAT(N'legacy-', i.id), i.branch_id, i.sku, i.quantity, i.quantity, NULL
    FROM dbo.inventory i
    WHERE i.quantity > 0 AND NOT EXISTS (
      SELECT 1 FROM dbo.inventory_lots lot WHERE lot.branch_id = i.branch_id AND lot.sku = i.sku
    );
  `);
};

const ensureManagerPricingIsAdminGranted = async () => {
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.app_migrations', N'U') IS NULL
      CREATE TABLE dbo.app_migrations (
        id NVARCHAR(100) NOT NULL CONSTRAINT PK_app_migrations PRIMARY KEY,
        applied_at DATETIME2(0) NOT NULL
      );
  `);
  await pool.request().query(`
    IF NOT EXISTS (SELECT 1 FROM dbo.app_migrations WHERE id = N'20261202_manager_pricing_admin_only')
    BEGIN
      UPDATE permission_row
      SET enabled = 0
      FROM dbo.staff_permissions permission_row
      JOIN dbo.staff member ON member.id = permission_row.staff_id
      WHERE member.role = N'Quản lý' AND permission_row.permission = N'pricing';

      INSERT INTO dbo.app_migrations (id, applied_at)
      VALUES (N'20261202_manager_pricing_admin_only', SYSUTCDATETIME());
    END;
  `);
};

const ensureStaffOperationalPermissions = async () => {
  await pool.request().query(`
    IF NOT EXISTS (
      SELECT 1 FROM dbo.app_migrations
      WHERE id = N'20261203_staff_operational_permissions'
    )
    BEGIN
      UPDATE permission_row
      SET enabled = 1
      FROM dbo.staff_permissions permission_row
      WHERE permission_row.permission IN
        (N'orders', N'products', N'pricing', N'import', N'inventory', N'revenue');

      UPDATE permission_row
      SET enabled = CASE WHEN member.role = N'Quản lý' THEN 1 ELSE 0 END
      FROM dbo.staff_permissions permission_row
      JOIN dbo.staff member ON member.id = permission_row.staff_id
      WHERE permission_row.permission = N'staff';

      INSERT INTO dbo.staff_permissions (staff_id, permission, enabled)
      SELECT member.id, permission_default.permission,
        CASE
          WHEN permission_default.permission = N'staff' AND member.role <> N'Quản lý' THEN 0
          ELSE 1
        END
      FROM dbo.staff member
      CROSS JOIN (VALUES
        (N'orders'), (N'products'), (N'pricing'), (N'import'),
        (N'inventory'), (N'revenue'), (N'staff')
      ) permission_default(permission)
      WHERE NOT EXISTS (
        SELECT 1
        FROM dbo.staff_permissions existing_permission
        WHERE existing_permission.staff_id = member.id
          AND existing_permission.permission = permission_default.permission
      );

      INSERT INTO dbo.app_migrations (id, applied_at)
      VALUES (N'20261203_staff_operational_permissions', SYSUTCDATETIME());
    END;
  `);
};

const ensureThreeStaffRolesAndScopedPricing = async () => {
  await pool.request().query(`
    IF NOT EXISTS (
      SELECT 1 FROM dbo.app_migrations
      WHERE id = N'20261203_three_staff_roles_scoped_pricing'
    )
    BEGIN
      UPDATE dbo.staff
      SET role = N'Nhân viên'
      WHERE role <> N'Quản lý' AND role <> N'Nhân viên';

      UPDATE account_row
      SET role = CASE WHEN member.role = N'Quản lý' THEN N'MANAGER' ELSE N'STAFF' END
      FROM dbo.accounts account_row
      JOIN dbo.staff member ON member.id = account_row.staff_id;

      UPDATE permission_row
      SET enabled = CASE
        WHEN permission_row.permission = N'pricing' THEN 0
        WHEN permission_row.permission = N'staff' AND member.role = N'Quản lý' THEN 1
        WHEN permission_row.permission = N'staff' THEN 0
        ELSE 1
      END
      FROM dbo.staff_permissions permission_row
      JOIN dbo.staff member ON member.id = permission_row.staff_id;

      INSERT INTO dbo.staff_permissions (staff_id, permission, enabled)
      SELECT member.id, permission_default.permission,
        CASE
          WHEN permission_default.permission = N'pricing' THEN 0
          WHEN permission_default.permission = N'staff' AND member.role <> N'Quản lý' THEN 0
          ELSE 1
        END
      FROM dbo.staff member
      CROSS JOIN (VALUES
        (N'orders'), (N'products'), (N'pricing'), (N'import'),
        (N'inventory'), (N'revenue'), (N'staff')
      ) permission_default(permission)
      WHERE NOT EXISTS (
        SELECT 1
        FROM dbo.staff_permissions existing_permission
        WHERE existing_permission.staff_id = member.id
          AND existing_permission.permission = permission_default.permission
      );

      INSERT INTO dbo.app_migrations (id, applied_at)
      VALUES (N'20261203_three_staff_roles_scoped_pricing', SYSUTCDATETIME());
    END;
  `);
};

const hasSchema = await tableExists('products');

if (reset || !hasSchema) {
  console.log(`  Đang tạo schema: ${config.schemaFile}`);
  await runScript(config.schemaFile);
  console.log(`  Đang nạp dữ liệu: ${config.seedFile}`);
  await runScript(config.seedFile);
}

await ensureImportPriceColumn();
await ensureExpiryDateColumn();
await ensureCostPriceColumn();
await ensureProductDescriptionColumns();
await ensureCitizenIdColumn();
await ensureStaffBranchAssignments();
await ensureStaffAppActivity();
await ensureNotificationsTable();
await dropCleanupTables();
await ensurePurchaseDraftsTable();
await ensureExpiryDisposalTables();
await ensureManagerPricingIsAdminGranted();
await ensureStaffOperationalPermissions();
await ensureThreeStaffRolesAndScopedPricing();
await ensurePosAndLoyaltySchema(pool);
await ensureCategoriesSchema(pool);
await ensureTransfersApprovalSchema(pool);
await ensureAuditsSchema(pool);
await ensureInvoiceLogsSchema(pool);

console.log('');
console.log(`  CSDL: ${config.databaseLabel}`);
console.log(
  `  ${await count('products')} sản phẩm · ${await count('inventory')} dòng tồn kho · ` +
    `${await count('orders')} đơn hàng · ${await count('stock_transfers')} phiếu kho · ` +
  `${await count('staff')} nhân viên · ${await count('accounts')} tài khoản · ` +
    `${await count('notifications')} thông báo`
);
console.log(reset || !hasSchema ? '  Đã tạo lại từ seed gốc.' : '  Sẵn sàng dùng.');
console.log('');

await closeDatabase();
