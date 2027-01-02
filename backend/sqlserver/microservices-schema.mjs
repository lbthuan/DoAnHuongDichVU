/**
 * Định nghĩa schema & dữ liệu seed tách riêng cho 6 Database Microservice (NFR-06, NFR-12).
 *
 * - Tuyệt đối KHÔNG có Foreign Key xuyên database/service.
 * - Chuẩn hóa toàn bộ timestamp mặc định sang UTC (`SYSUTCDATETIME()`).
 * - Report Service (:5007) là Read-Only qua HTTP nội bộ + Redis, KHÔNG sở hữu DB.
 */

const IDEMPOTENCY_KEYS_DDL = `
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
`;

const SEED_PASSWORD_HASH =
  'scrypt$46febfd3a4233173f0b4cc7bf6dd5c75$cd16ead3c402e3c2c58d37b35ce8dfe40222455a899a796740eed309cb2367b71fc190aa1baf7cc5cdb3aa0cb4600c53de8c8796025e13dc3d1d2a0ce79d74ef';

export const MICROSERVICE_DATABASES = [
  {
    service: 'identity',
    name: 'StoreIdentityDB',
    envKey: 'IDENTITY_DB_NAME',
    tables: [
      'branches',
      'staff',
      'staff_branch_assignments',
      'staff_permissions',
      'accounts',
      'user_sessions',
      'notifications',
    ],
    markerTable: 'accounts',
    dropOrder: [
      'notifications',
      'user_sessions',
      'accounts',
      'staff_permissions',
      'staff_branch_assignments',
      'staff',
      'branches',
    ],
    schemaSql: `
      IF OBJECT_ID(N'dbo.branches', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.branches (
          id             NVARCHAR(20)  NOT NULL CONSTRAINT PK_branches PRIMARY KEY,
          name           NVARCHAR(100) NOT NULL,
          address        NVARCHAR(200) NOT NULL,
          phone          NVARCHAR(20)  NULL,
          lat            FLOAT         NULL,
          lng            FLOAT         NULL,
          is_main_branch BIT           NOT NULL CONSTRAINT DF_branches_main DEFAULT 0,
          CONSTRAINT CK_branches_main CHECK (is_main_branch IN (0, 1))
        );
      END;

      IF OBJECT_ID(N'dbo.staff', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.staff (
          id                 NVARCHAR(20)  NOT NULL CONSTRAINT PK_staff PRIMARY KEY,
          branch_id          NVARCHAR(20)  NOT NULL,
          code               NVARCHAR(10)  NOT NULL,
          name               NVARCHAR(100) NOT NULL,
          phone              NVARCHAR(20)  NULL,
          citizen_id         NVARCHAR(12)  NULL,
          email              NVARCHAR(100) NOT NULL CONSTRAINT UQ_staff_email UNIQUE,
          role               NVARCHAR(30)  NOT NULL,
          status             NVARCHAR(20)  NOT NULL CONSTRAINT DF_staff_status DEFAULT N'ACTIVE',
          is_cashier         BIT           NOT NULL CONSTRAINT DF_staff_cashier DEFAULT 0,
          is_logged_in_pos   BIT           NOT NULL CONSTRAINT DF_staff_pos DEFAULT 0,
          last_active_pos_at DATETIME2(0)  NULL,
          last_active_at     DATETIME2(0)  NULL,
          joined_at          DATETIME2(0)  NULL,
          last_login_at      DATETIME2(0)  NULL,
          lock_reason        NVARCHAR(300) NULL,
          deleted_at         DATETIME2(0)  NULL,
          CONSTRAINT FK_staff_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id),
          CONSTRAINT CK_staff_status CHECK (status IN (N'ACTIVE', N'LOCKED')),
          CONSTRAINT CK_staff_cashier CHECK (is_cashier IN (0, 1)),
          CONSTRAINT CK_staff_pos CHECK (is_logged_in_pos IN (0, 1))
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.staff') AND name = N'idx_staff_branch')
        CREATE INDEX idx_staff_branch ON dbo.staff(branch_id);

      IF OBJECT_ID(N'dbo.staff_branch_assignments', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.staff_branch_assignments (
          staff_id  NVARCHAR(20) NOT NULL,
          branch_id NVARCHAR(20) NOT NULL,
          CONSTRAINT PK_staff_branch_assignments PRIMARY KEY (staff_id, branch_id),
          CONSTRAINT FK_staff_branch_assignments_staff FOREIGN KEY (staff_id)
            REFERENCES dbo.staff(id) ON DELETE CASCADE,
          CONSTRAINT FK_staff_branch_assignments_branch FOREIGN KEY (branch_id)
            REFERENCES dbo.branches(id)
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.staff_branch_assignments') AND name = N'idx_staff_branch_assignments_branch')
        CREATE INDEX idx_staff_branch_assignments_branch
        ON dbo.staff_branch_assignments(branch_id, staff_id);

      IF OBJECT_ID(N'dbo.staff_permissions', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.staff_permissions (
          staff_id   NVARCHAR(20) NOT NULL,
          permission NVARCHAR(20) NOT NULL,
          enabled    BIT          NOT NULL,
          CONSTRAINT PK_staff_permissions PRIMARY KEY (staff_id, permission),
          CONSTRAINT FK_permissions_staff FOREIGN KEY (staff_id)
            REFERENCES dbo.staff(id) ON DELETE CASCADE,
          CONSTRAINT CK_permissions_name CHECK (permission IN
            (N'orders', N'products', N'pricing', N'import', N'inventory', N'revenue', N'staff')),
          CONSTRAINT CK_permissions_enabled CHECK (enabled IN (0, 1))
        );
      END;

      IF OBJECT_ID(N'dbo.accounts', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.accounts (
          user_id       NVARCHAR(20)  NOT NULL CONSTRAINT PK_accounts PRIMARY KEY,
          staff_id      NVARCHAR(20)  NULL,
          name          NVARCHAR(100) NOT NULL,
          phone         NVARCHAR(30)  NULL,
          email         NVARCHAR(100) NOT NULL CONSTRAINT UQ_accounts_email UNIQUE,
          password_hash NVARCHAR(300) NOT NULL,
          role          NVARCHAR(20)  NOT NULL,
          branch_id     NVARCHAR(20)  NULL,
          CONSTRAINT FK_accounts_staff FOREIGN KEY (staff_id) REFERENCES dbo.staff(id) ON DELETE CASCADE,
          CONSTRAINT FK_accounts_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id),
          CONSTRAINT CK_accounts_role CHECK (role IN (N'ADMIN', N'MANAGER', N'STAFF', N'CUSTOMER'))
        );
      END;

      IF OBJECT_ID(N'dbo.user_sessions', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.user_sessions (
          id              NVARCHAR(40) NOT NULL CONSTRAINT PK_user_sessions PRIMARY KEY,
          user_id         NVARCHAR(20) NOT NULL,
          store_id        NVARCHAR(20) NULL,
          role            NVARCHAR(20) NOT NULL,
          client_platform NVARCHAR(20) NOT NULL CONSTRAINT DF_sessions_platform DEFAULT N'web',
          login_at        DATETIME2(0) NOT NULL CONSTRAINT DF_sessions_login DEFAULT SYSUTCDATETIME(),
          last_active_at  DATETIME2(0) NOT NULL CONSTRAINT DF_sessions_active DEFAULT SYSUTCDATETIME(),
          logout_at       DATETIME2(0) NULL,
          CONSTRAINT FK_user_sessions_user FOREIGN KEY (user_id) REFERENCES dbo.accounts(user_id)
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.user_sessions') AND name = N'idx_user_sessions_user')
        CREATE INDEX idx_user_sessions_user ON dbo.user_sessions(user_id, logout_at, last_active_at DESC);
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.user_sessions') AND name = N'idx_user_sessions_store')
        CREATE INDEX idx_user_sessions_store ON dbo.user_sessions(store_id, logout_at, last_active_at DESC);

      IF OBJECT_ID(N'dbo.notifications', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.notifications (
          id                NVARCHAR(40)  NOT NULL CONSTRAINT PK_notifications PRIMARY KEY,
          recipient_user_id NVARCHAR(20)  NOT NULL,
          type              NVARCHAR(30)  NOT NULL,
          title             NVARCHAR(150) NOT NULL,
          message           NVARCHAR(500) NOT NULL,
          target_path       NVARCHAR(300) NULL,
          entity_type       NVARCHAR(30)  NULL,
          entity_id         NVARCHAR(40)  NULL,
          idempotency_key   NVARCHAR(100) NULL,
          is_read           BIT           NOT NULL CONSTRAINT DF_notifications_is_read DEFAULT 0,
          read_at           DATETIME2(0)  NULL,
          created_at        DATETIME2(0)  NOT NULL CONSTRAINT DF_notifications_created DEFAULT SYSUTCDATETIME(),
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
    `,
    seedSql: `
      IF NOT EXISTS (SELECT 1 FROM dbo.branches)
      BEGIN
        INSERT INTO dbo.branches (id, name, address, phone, lat, lng, is_main_branch) VALUES
          (N'b1', N'Chi nhánh Quận 1', N'123 Nguyễn Huệ, P. Bến Nghé, Q.1, TP.HCM', N'028 3821 0001', 10.7731, 106.7030, 1),
          (N'b2', N'Chi nhánh Quận 3', N'45 Võ Văn Tần, P.6, Q.3, TP.HCM', N'028 3930 0002', 10.7782, 106.6889, 0),
          (N'b3', N'Chi nhánh Thủ Đức', N'78 Võ Văn Ngân, TP. Thủ Đức, TP.HCM', N'028 3896 0003', 10.8506, 106.7592, 0);
      END;

      IF NOT EXISTS (SELECT 1 FROM dbo.staff)
      BEGIN
        INSERT INTO dbo.staff (id, branch_id, code, name, phone, email, role, status, is_cashier, is_logged_in_pos, last_active_pos_at, last_active_at, joined_at, last_login_at, lock_reason, deleted_at) VALUES
          (N'st1', N'b1', N'NV001', N'Nguyễn Minh Anh', N'090 123 4567', N'minhanh@cuahang.vn', N'Quản lý', N'ACTIVE', 1, 1, DATEADD(MINUTE, -37, SYSUTCDATETIME()), DATEADD(MINUTE, -10, SYSUTCDATETIME()), DATEADD(MINUTE, -458303, SYSUTCDATETIME()), DATEADD(MINUTE, -37, SYSUTCDATETIME()), NULL, NULL),
          (N'st2', N'b1', N'NV002', N'Trần Hoàng Nam', N'091 234 5678', N'hoangnam@cuahang.vn', N'Nhân viên', N'ACTIVE', 1, 1, DATEADD(MINUTE, -45, SYSUTCDATETIME()), DATEADD(MINUTE, -10, SYSUTCDATETIME()), DATEADD(MINUTE, -181823, SYSUTCDATETIME()), DATEADD(MINUTE, -45, SYSUTCDATETIME()), NULL, NULL),
          (N'st3', N'b1', N'NV003', N'Lê Ngọc Mai', N'093 345 6789', N'ngocmai@cuahang.vn', N'Nhân viên', N'ACTIVE', 0, 0, NULL, NULL, DATEADD(MINUTE, -181823, SYSUTCDATETIME()), NULL, NULL, NULL),
          (N'st4', N'b1', N'NV004', N'Phạm Tuấn Anh', N'094 456 7890', N'tuananh@cuahang.vn', N'Nhân viên', N'LOCKED', 1, 0, NULL, NULL, DATEADD(MINUTE, -181823, SYSUTCDATETIME()), DATEADD(MINUTE, -12818, SYSUTCDATETIME()), N'Nghỉ phép dài ngày, tạm khoá tài khoản', NULL),
          (N'st5', N'b2', N'NV101', N'Phạm Gia Hân', N'090 911 1222', N'giahan@cuahang.vn', N'Quản lý', N'ACTIVE', 1, 1, DATEADD(MINUTE, -40, SYSUTCDATETIME()), DATEADD(MINUTE, -10, SYSUTCDATETIME()), DATEADD(MINUTE, -181823, SYSUTCDATETIME()), DATEADD(MINUTE, -40, SYSUTCDATETIME()), NULL, NULL),
          (N'st6', N'b3', N'NV201', N'Đỗ Nhật Minh', N'091 833 3444', N'nhatminh@cuahang.vn', N'Nhân viên', N'ACTIVE', 1, 1, DATEADD(MINUTE, -100, SYSUTCDATETIME()), NULL, DATEADD(MINUTE, -181823, SYSUTCDATETIME()), DATEADD(MINUTE, -100, SYSUTCDATETIME()), NULL, NULL);

        INSERT INTO dbo.staff_branch_assignments (staff_id, branch_id)
        SELECT id, branch_id FROM dbo.staff;

        INSERT INTO dbo.staff_permissions (staff_id, permission, enabled)
        SELECT member.id, p.permission,
          CASE
            WHEN p.permission = N'pricing' THEN 0
            WHEN p.permission = N'staff' AND member.role <> N'Quản lý' THEN 0
            ELSE 1
          END
        FROM dbo.staff member
        CROSS JOIN (VALUES
          (N'orders'), (N'products'), (N'pricing'), (N'import'),
          (N'inventory'), (N'revenue'), (N'staff')
        ) p(permission);
      END;

      IF NOT EXISTS (SELECT 1 FROM dbo.accounts)
      BEGIN
        INSERT INTO dbo.accounts (user_id, staff_id, name, email, password_hash, role, branch_id) VALUES
          (N'u1', NULL, N'Quản lý Nguyễn', N'admin@storeops.vn', N'${SEED_PASSWORD_HASH}', N'ADMIN', N'b1'),
          (N'st1', N'st1', N'Nguyễn Minh Anh', N'minhanh@cuahang.vn', N'${SEED_PASSWORD_HASH}', N'MANAGER', N'b1'),
          (N'st2', N'st2', N'Trần Hoàng Nam', N'hoangnam@cuahang.vn', N'${SEED_PASSWORD_HASH}', N'STAFF', N'b1'),
          (N'st3', N'st3', N'Lê Ngọc Mai', N'ngocmai@cuahang.vn', N'${SEED_PASSWORD_HASH}', N'STAFF', N'b1'),
          (N'st4', N'st4', N'Phạm Tuấn Anh', N'tuananh@cuahang.vn', N'${SEED_PASSWORD_HASH}', N'STAFF', N'b1'),
          (N'st5', N'st5', N'Phạm Gia Hân', N'giahan@cuahang.vn', N'${SEED_PASSWORD_HASH}', N'MANAGER', N'b2'),
          (N'st6', N'st6', N'Đỗ Nhật Minh', N'nhatminh@cuahang.vn', N'${SEED_PASSWORD_HASH}', N'STAFF', N'b3');
      END;
    `,
  },
  {
    service: 'catalog',
    name: 'StoreCatalogDB',
    envKey: 'CATALOG_DB_NAME',
    tables: ['categories', 'products'],
    markerTable: 'products',
    dropOrder: ['products', 'categories'],
    schemaSql: `
      IF OBJECT_ID(N'dbo.categories', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.categories (
          id          NVARCHAR(20)  NOT NULL CONSTRAINT PK_categories PRIMARY KEY,
          name        NVARCHAR(50)  NOT NULL,
          description NVARCHAR(200) NULL,
          created_at  DATETIME2(0)  NOT NULL CONSTRAINT DF_categories_created DEFAULT SYSUTCDATETIME(),
          updated_at  DATETIME2(0)  NOT NULL CONSTRAINT DF_categories_updated DEFAULT SYSUTCDATETIME()
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.categories') AND name = N'ux_categories_name')
        CREATE UNIQUE INDEX ux_categories_name ON dbo.categories(name);

      IF OBJECT_ID(N'dbo.products', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.products (
          sku                    NVARCHAR(20)  NOT NULL CONSTRAINT PK_products PRIMARY KEY,
          name                   NVARCHAR(200) NOT NULL,
          category               NVARCHAR(50)  NOT NULL,
          category_id            NVARCHAR(20)  NULL,
          unit                   NVARCHAR(20)  NOT NULL,
          price                  INT           NOT NULL,
          cost_price             INT           NULL,
          barcode                NVARCHAR(50)  NULL,
          capacity_weight        NVARCHAR(80)  NULL,
          appearance_description NVARCHAR(300) NULL,
          image_mime_type        NVARCHAR(50)  NULL,
          image_base64           NVARCHAR(MAX) NULL,
          min_threshold          INT           NOT NULL CONSTRAINT DF_products_min DEFAULT 10,
          image_file             NVARCHAR(50)  NULL,
          status                 NVARCHAR(20)  NOT NULL CONSTRAINT DF_products_status DEFAULT N'ACTIVE',
          created_at             DATETIME2(0)  NOT NULL CONSTRAINT DF_products_created DEFAULT SYSUTCDATETIME(),
          CONSTRAINT FK_products_category FOREIGN KEY (category_id) REFERENCES dbo.categories(id),
          CONSTRAINT CK_products_price CHECK (price >= 0),
          CONSTRAINT CK_products_cost_price CHECK (cost_price IS NULL OR cost_price >= 0),
          CONSTRAINT CK_products_min CHECK (min_threshold >= 0)
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.products') AND name = N'ux_products_barcode')
        CREATE UNIQUE INDEX ux_products_barcode ON dbo.products(barcode) WHERE barcode IS NOT NULL;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.products') AND name = N'idx_products_category_id')
        CREATE INDEX idx_products_category_id ON dbo.products(category_id);
    `,
    seedSql: `
      IF NOT EXISTS (SELECT 1 FROM dbo.products)
      BEGIN
        INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES
          (N'SP-001', N'Nước suối Aquafina 500ml', N'Đồ uống', N'chai', 8000, N'8934683014011', 12, N'sp-001.jpg'),
          (N'SP-002', N'Coca-Cola lon 320ml', N'Đồ uống', N'lon', 12000, N'8935049500110', 18, N'sp-002.jpg'),
          (N'SP-003', N'Trà xanh không độ 500ml', N'Đồ uống', N'chai', 11000, N'8936222100011', 10, N'sp-003.jpg'),
          (N'SP-004', N'Cà phê sữa lon 235ml', N'Đồ uống', N'lon', 15000, NULL, 8, N'sp-004.jpg'),
          (N'SP-005', N'Sting dâu 330ml', N'Đồ uống', N'lon', 12000, N'8935049500325', 15, N'sp-005.jpg'),
          (N'SP-006', N'Sữa tươi TH true MILK 220ml', N'Sữa & trứng', N'hộp', 10000, NULL, 12, N'sp-006.jpg'),
          (N'SP-007', N'Sữa chua Vinamilk 100g', N'Sữa & trứng', N'hộp', 7000, N'8936024001234', 10, N'sp-007.jpg'),
          (N'SP-008', N'Trứng gà hộp 10 quả', N'Sữa & trứng', N'hộp', 32000, NULL, 10, N'sp-008.jpg'),
          (N'SP-009', N'Sữa đậu nành Fami 200ml', N'Sữa & trứng', N'hộp', 8000, NULL, 10, N'sp-009.jpg'),
          (N'SP-010', N'Mì Hảo Hảo tôm chua cay 75g', N'Thực phẩm', N'gói', 5000, N'8934563380011', 20, N'sp-010.jpg'),
          (N'SP-011', N'Mì Omachi bò 80g', N'Thực phẩm', N'gói', 9000, NULL, 15, N'sp-011.jpg'),
          (N'SP-012', N'Xúc xích Vissan 100g', N'Thực phẩm', N'gói', 14000, NULL, 8, N'sp-012.jpg'),
          (N'SP-013', N'Bánh mì sandwich 340g', N'Thực phẩm', N'gói', 26000, NULL, 8, N'sp-013.jpg'),
          (N'SP-014', N'Khoai tây chiên Lay''s 40g', N'Bánh kẹo', N'gói', 10000, N'8934673001234', 12, N'sp-014.jpg'),
          (N'SP-015', N'Bánh quy Oreo 137g', N'Bánh kẹo', N'gói', 18000, NULL, 10, N'sp-015.jpg'),
          (N'SP-016', N'Snack Oishi tôm 40g', N'Bánh kẹo', N'gói', 9000, NULL, 12, N'sp-016.jpg'),
          (N'SP-017', N'Nước mắm Nam Ngư 300ml', N'Gia vị', N'chai', 22000, NULL, 8, N'sp-017.jpg'),
          (N'SP-018', N'Dầu ăn Tường An 300ml', N'Gia vị', N'chai', 28000, NULL, 8, N'sp-018.jpg'),
          (N'SP-019', N'Khăn giấy Bless You 100 tờ', N'Hóa phẩm', N'gói', 16000, NULL, 6, N'sp-019.jpg'),
          (N'SP-020', N'Nước rửa tay Lifebuoy 200ml', N'Hóa phẩm', N'chai', 30000, NULL, 12, N'sp-020.jpg');

        UPDATE dbo.products
        SET cost_price = CAST(ROUND(price * 0.65 / 1000.0, 0) * 1000 AS INT)
        WHERE cost_price IS NULL;

        INSERT INTO dbo.categories (id, name)
        SELECT
          N'cat-' + LEFT(REPLACE(CONVERT(NVARCHAR(36), NEWID()), N'-', N''), 12),
          src.name
        FROM (
          SELECT MIN(LTRIM(RTRIM(p.category))) AS name
          FROM dbo.products p
          WHERE p.category IS NOT NULL AND LTRIM(RTRIM(p.category)) <> N''
          GROUP BY LOWER(LTRIM(RTRIM(p.category)))
        ) src
        WHERE NOT EXISTS (
          SELECT 1 FROM dbo.categories c WHERE LOWER(c.name) = LOWER(src.name)
        );

        UPDATE p
        SET p.category_id = c.id
        FROM dbo.products p
        JOIN dbo.categories c ON LOWER(c.name) = LOWER(LTRIM(RTRIM(p.category)))
        WHERE p.category_id IS NULL;
      END;
    `,
  },
  {
    service: 'inventory',
    name: 'StoreInventoryDB',
    envKey: 'INVENTORY_DB_NAME',
    tables: [
      'inventory',
      'inventory_lots',
      'stock_transfers',
      'stock_transfer_items',
      'stock_transfer_shortage_lines',
      'stock_audits',
      'stock_audit_items',
      'purchase_drafts',
      'expired_disposals',
      'expired_disposal_evidence',
      'expired_disposal_drafts',
      'idempotency_keys',
    ],
    markerTable: 'inventory',
    dropOrder: [
      'expired_disposal_evidence',
      'expired_disposals',
      'expired_disposal_drafts',
      'stock_audit_items',
      'stock_audits',
      'inventory_lots',
      'stock_transfer_shortage_lines',
      'stock_transfer_items',
      'stock_transfers',
      'purchase_drafts',
      'inventory',
      'idempotency_keys',
    ],
    schemaSql: `
      IF OBJECT_ID(N'dbo.inventory', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.inventory (
          id         NVARCHAR(20) NOT NULL CONSTRAINT PK_inventory PRIMARY KEY,
          branch_id  NVARCHAR(20) NOT NULL,
          sku        NVARCHAR(20) NOT NULL,
          quantity   INT          NOT NULL CONSTRAINT DF_inventory_qty DEFAULT 0,
          updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_inventory_updated DEFAULT SYSUTCDATETIME(),
          CONSTRAINT UQ_inventory_branch_sku UNIQUE (branch_id, sku),
          CONSTRAINT CK_inventory_qty CHECK (quantity >= 0)
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.inventory') AND name = N'idx_inventory_branch')
        CREATE INDEX idx_inventory_branch ON dbo.inventory(branch_id);
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.inventory') AND name = N'idx_inventory_sku')
        CREATE INDEX idx_inventory_sku ON dbo.inventory(sku);

      IF OBJECT_ID(N'dbo.stock_transfers', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.stock_transfers (
          id                   NVARCHAR(20)  NOT NULL CONSTRAINT PK_stock_transfers PRIMARY KEY,
          code                 NVARCHAR(30)  NOT NULL CONSTRAINT UQ_stock_transfers_code UNIQUE,
          type                 NVARCHAR(20)  NOT NULL,
          status               NVARCHAR(20)  NOT NULL CONSTRAINT DF_transfers_status DEFAULT N'PENDING',
          from_branch_id       NVARCHAR(20)  NULL,
          to_branch_id         NVARCHAR(20)  NOT NULL,
          created_by_name      NVARCHAR(100) NOT NULL,
          handler_name         NVARCHAR(100) NULL,
          receiver_name        NVARCHAR(100) NULL,
          handled_by_name      NVARCHAR(100) NULL,
          note                 NVARCHAR(300) NULL,
          shortage_note        NVARCHAR(300) NULL,
          shortage_reported_at DATETIME2(0)  NULL,
          reject_reason        NVARCHAR(300) NULL,
          created_at           DATETIME2(0)  NOT NULL,
          CONSTRAINT CK_transfers_type CHECK (type IN (N'IMPORT', N'TRANSFER')),
          CONSTRAINT CK_transfers_status CHECK (status IN (N'PENDING', N'APPROVED', N'RECEIVED', N'SHORTAGE', N'CANCELLED', N'REJECTED'))
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.stock_transfers') AND name = N'idx_transfers_to')
        CREATE INDEX idx_transfers_to ON dbo.stock_transfers(to_branch_id);
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.stock_transfers') AND name = N'idx_transfers_from')
        CREATE INDEX idx_transfers_from ON dbo.stock_transfers(from_branch_id);

      IF OBJECT_ID(N'dbo.stock_transfer_items', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.stock_transfer_items (
          id           INT           NOT NULL IDENTITY(1, 1) CONSTRAINT PK_transfer_items PRIMARY KEY,
          transfer_id  NVARCHAR(20)  NOT NULL,
          item_id      NVARCHAR(20)  NOT NULL,
          item_name    NVARCHAR(200) NOT NULL,
          quantity     INT           NOT NULL,
          unit         NVARCHAR(20)  NOT NULL,
          import_price INT           NULL,
          expiry_date  DATE          NULL,
          CONSTRAINT FK_transfer_items_transfer FOREIGN KEY (transfer_id)
            REFERENCES dbo.stock_transfers(id) ON DELETE CASCADE,
          CONSTRAINT CK_transfer_items_qty CHECK (quantity > 0),
          CONSTRAINT CK_transfer_items_import_price CHECK (import_price IS NULL OR import_price >= 0)
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.stock_transfer_items') AND name = N'idx_transfer_items_transfer')
        CREATE INDEX idx_transfer_items_transfer ON dbo.stock_transfer_items(transfer_id);

      IF OBJECT_ID(N'dbo.inventory_lots', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.inventory_lots (
          id                 NVARCHAR(40) NOT NULL CONSTRAINT PK_inventory_lots PRIMARY KEY,
          branch_id          NVARCHAR(20) NOT NULL,
          sku                NVARCHAR(20) NOT NULL,
          source_transfer_id NVARCHAR(20) NULL,
          received_quantity  INT          NOT NULL,
          remaining_quantity INT          NOT NULL,
          expiry_date        DATE         NULL,
          created_at         DATETIME2(0) NOT NULL CONSTRAINT DF_inventory_lots_created DEFAULT SYSUTCDATETIME(),
          CONSTRAINT FK_inventory_lots_receipt FOREIGN KEY (source_transfer_id) REFERENCES dbo.stock_transfers(id),
          CONSTRAINT CK_inventory_lots_received CHECK (received_quantity > 0),
          CONSTRAINT CK_inventory_lots_remaining CHECK (remaining_quantity >= 0 AND remaining_quantity <= received_quantity)
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.inventory_lots') AND name = N'idx_inventory_lots_expiry')
        CREATE INDEX idx_inventory_lots_expiry ON dbo.inventory_lots(branch_id, sku, expiry_date, remaining_quantity);

      IF OBJECT_ID(N'dbo.stock_transfer_shortage_lines', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.stock_transfer_shortage_lines (
          transfer_id       NVARCHAR(20)  NOT NULL,
          item_id           NVARCHAR(20)  NOT NULL,
          item_name         NVARCHAR(200) NOT NULL,
          unit              NVARCHAR(20)  NOT NULL,
          expected_quantity INT           NOT NULL,
          missing_quantity  INT           NOT NULL,
          received_quantity INT           NOT NULL,
          CONSTRAINT PK_shortage_lines PRIMARY KEY (transfer_id, item_id),
          CONSTRAINT FK_shortage_transfer FOREIGN KEY (transfer_id)
            REFERENCES dbo.stock_transfers(id) ON DELETE CASCADE,
          CONSTRAINT CK_shortage_missing CHECK (missing_quantity >= 0)
        );
      END;

      IF OBJECT_ID(N'dbo.stock_audits', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.stock_audits (
          id                 NVARCHAR(40)  NOT NULL CONSTRAINT PK_stock_audits PRIMARY KEY,
          branch_id          NVARCHAR(20)  NOT NULL,
          status             NVARCHAR(20)  NOT NULL CONSTRAINT DF_stock_audits_status DEFAULT N'DRAFT',
          note               NVARCHAR(500) NULL,
          created_by_user_id NVARCHAR(20)  NULL,
          created_by_name    NVARCHAR(100) NOT NULL,
          created_at         DATETIME2(0)  NOT NULL CONSTRAINT DF_stock_audits_created DEFAULT SYSUTCDATETIME(),
          closed_by_name     NVARCHAR(100) NULL,
          closed_at          DATETIME2(0)  NULL,
          CONSTRAINT CK_stock_audits_status CHECK (status IN (N'DRAFT', N'COUNTED', N'CLOSED', N'CANCELLED'))
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.stock_audits') AND name = N'idx_stock_audits_branch_created')
        CREATE INDEX idx_stock_audits_branch_created ON dbo.stock_audits(branch_id, created_at DESC, id DESC);

      IF OBJECT_ID(N'dbo.stock_audit_items', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.stock_audit_items (
          audit_id         NVARCHAR(40)  NOT NULL,
          sku              NVARCHAR(20)  NOT NULL,
          product_name     NVARCHAR(200) NOT NULL,
          unit             NVARCHAR(20)  NOT NULL,
          system_quantity  INT           NOT NULL,
          counted_quantity INT           NULL,
          difference       INT           NULL,
          CONSTRAINT PK_stock_audit_items PRIMARY KEY (audit_id, sku),
          CONSTRAINT FK_stock_audit_items_audit FOREIGN KEY (audit_id)
            REFERENCES dbo.stock_audits(id) ON DELETE CASCADE,
          CONSTRAINT CK_stock_audit_items_system CHECK (system_quantity >= 0),
          CONSTRAINT CK_stock_audit_items_counted CHECK (counted_quantity IS NULL OR counted_quantity >= 0)
        );
      END;

      IF OBJECT_ID(N'dbo.purchase_drafts', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.purchase_drafts (
          id                 NVARCHAR(40)  NOT NULL CONSTRAINT PK_purchase_drafts PRIMARY KEY,
          code               NVARCHAR(30)  NOT NULL,
          branch_id          NVARCHAR(20)  NOT NULL,
          created_by_user_id NVARCHAR(20)  NOT NULL,
          created_by_name    NVARCHAR(100) NOT NULL,
          payload            NVARCHAR(MAX) NOT NULL,
          updated_at         DATETIME2(0)  NOT NULL CONSTRAINT DF_purchase_drafts_updated DEFAULT SYSUTCDATETIME()
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.purchase_drafts') AND name = N'idx_purchase_drafts_owner')
        CREATE INDEX idx_purchase_drafts_owner ON dbo.purchase_drafts(created_by_user_id, updated_at DESC);

      IF OBJECT_ID(N'dbo.expired_disposals', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.expired_disposals (
          id                 NVARCHAR(40)  NOT NULL CONSTRAINT PK_expired_disposals PRIMARY KEY,
          code               NVARCHAR(40)  NOT NULL CONSTRAINT UQ_expired_disposals_code UNIQUE,
          branch_id          NVARCHAR(20)  NOT NULL,
          lot_id             NVARCHAR(40)  NULL,
          sku                NVARCHAR(20)  NOT NULL,
          product_name       NVARCHAR(200) NOT NULL,
          quantity           INT           NOT NULL,
          unit               NVARCHAR(20)  NOT NULL,
          expiry_date        DATE          NULL,
          reason             NVARCHAR(30)  NOT NULL CONSTRAINT DF_expired_disposals_reason DEFAULT N'EXPIRED',
          note               NVARCHAR(500) NULL,
          created_by_user_id NVARCHAR(20)  NOT NULL,
          created_by_name    NVARCHAR(100) NOT NULL,
          created_at         DATETIME2(0)  NOT NULL CONSTRAINT DF_expired_disposals_created DEFAULT SYSUTCDATETIME(),
          CONSTRAINT FK_expired_disposals_lot FOREIGN KEY (lot_id) REFERENCES dbo.inventory_lots(id),
          CONSTRAINT CK_expired_disposals_quantity CHECK (quantity > 0),
          CONSTRAINT CK_expired_disposals_reason CHECK (reason = N'EXPIRED')
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.expired_disposals') AND name = N'idx_expired_disposals_branch_created')
        CREATE INDEX idx_expired_disposals_branch_created ON dbo.expired_disposals(branch_id, created_at DESC, id DESC);

      IF OBJECT_ID(N'dbo.expired_disposal_evidence', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.expired_disposal_evidence (
          id          NVARCHAR(40)  NOT NULL CONSTRAINT PK_expired_disposal_evidence PRIMARY KEY,
          disposal_id NVARCHAR(40)  NOT NULL,
          file_name   NVARCHAR(200) NOT NULL,
          mime_type   NVARCHAR(50)  NOT NULL,
          data_base64 NVARCHAR(MAX) NOT NULL,
          created_at  DATETIME2(0)  NOT NULL CONSTRAINT DF_expired_disposal_evidence_created DEFAULT SYSUTCDATETIME(),
          CONSTRAINT FK_expired_disposal_evidence_disposal FOREIGN KEY (disposal_id)
            REFERENCES dbo.expired_disposals(id) ON DELETE CASCADE
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.expired_disposal_evidence') AND name = N'idx_expired_disposal_evidence_disposal')
        CREATE INDEX idx_expired_disposal_evidence_disposal ON dbo.expired_disposal_evidence(disposal_id);

      IF OBJECT_ID(N'dbo.expired_disposal_drafts', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.expired_disposal_drafts (
          id                 NVARCHAR(40)  NOT NULL CONSTRAINT PK_expired_disposal_drafts PRIMARY KEY,
          branch_id          NVARCHAR(20)  NOT NULL,
          sku                NVARCHAR(20)  NOT NULL,
          created_by_user_id NVARCHAR(20)  NOT NULL,
          payload            NVARCHAR(MAX) NOT NULL,
          updated_at         DATETIME2(0)  NOT NULL CONSTRAINT DF_expired_disposal_drafts_updated DEFAULT SYSUTCDATETIME()
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.expired_disposal_drafts') AND name = N'idx_expired_disposal_drafts_user')
        CREATE INDEX idx_expired_disposal_drafts_user ON dbo.expired_disposal_drafts(created_by_user_id, updated_at DESC);

      ${IDEMPOTENCY_KEYS_DDL}
    `,
    seedSql: `
      IF NOT EXISTS (SELECT 1 FROM dbo.inventory)
      BEGIN
        INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES
          (N'i1', N'b1', N'SP-001', 24, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i2', N'b1', N'SP-002', 36, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i3', N'b1', N'SP-003', 18, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i4', N'b1', N'SP-004', 12, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i5', N'b1', N'SP-005', 30, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i6', N'b1', N'SP-006', 20, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i7', N'b1', N'SP-007', 16, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i8', N'b1', N'SP-008', 9, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i9', N'b1', N'SP-009', 14, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i10', N'b1', N'SP-010', 40, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i11', N'b1', N'SP-011', 25, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i12', N'b1', N'SP-012', 3, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i13', N'b1', N'SP-013', 6, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i14', N'b1', N'SP-014', 28, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i15', N'b1', N'SP-015', 15, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i16', N'b1', N'SP-016', 22, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i17', N'b1', N'SP-017', 11, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i18', N'b1', N'SP-018', 7, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i19', N'b1', N'SP-019', 0, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i20', N'b1', N'SP-020', 18, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i21', N'b2', N'SP-001', 18, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i22', N'b2', N'SP-002', 24, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i23', N'b2', N'SP-003', 12, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i24', N'b2', N'SP-005', 20, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i25', N'b2', N'SP-006', 15, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i26', N'b2', N'SP-007', 12, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i27', N'b2', N'SP-008', 14, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i28', N'b2', N'SP-009', 12, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i29', N'b2', N'SP-010', 26, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i30', N'b2', N'SP-011', 16, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i31', N'b2', N'SP-014', 16, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i32', N'b2', N'SP-015', 12, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i33', N'b2', N'SP-019', 9, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i34', N'b2', N'SP-020', 14, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i35', N'b3', N'SP-001', 14, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i36', N'b3', N'SP-002', 20, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i37', N'b3', N'SP-004', 10, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i38', N'b3', N'SP-005', 18, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i39', N'b3', N'SP-006', 15, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i40', N'b3', N'SP-010', 30, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i41', N'b3', N'SP-011', 18, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i42', N'b3', N'SP-013', 12, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i43', N'b3', N'SP-016', 14, DATEADD(MINUTE, -35, SYSUTCDATETIME())),
          (N'i44', N'b3', N'SP-020', 15, DATEADD(MINUTE, -35, SYSUTCDATETIME()));

        INSERT INTO dbo.inventory_lots (id, branch_id, sku, received_quantity, remaining_quantity, expiry_date)
        SELECT CONCAT(N'legacy-', i.id), i.branch_id, i.sku, i.quantity, i.quantity, NULL
        FROM dbo.inventory i
        WHERE i.quantity > 0;
      END;

      IF NOT EXISTS (SELECT 1 FROM dbo.stock_transfers)
      BEGIN
        INSERT INTO dbo.stock_transfers (id, code, type, status, from_branch_id, to_branch_id, created_by_name, handler_name, receiver_name, handled_by_name, note, shortage_note, shortage_reported_at, created_at) VALUES
          (N't1', N'PCK-102', N'TRANSFER', N'PENDING', N'b2', N'b1', N'Phạm Gia Hân', N'Trần Hoàng Nam', N'Nguyễn Minh Anh', NULL, N'Bổ sung hàng cho chi nhánh Quận 1 trước cuối tuần.', NULL, NULL, DATEADD(MINUTE, -353, SYSUTCDATETIME())),
          (N't2', N'PNK-012', N'IMPORT', N'PENDING', NULL, N'b1', N'Lê Bảo Trâm', NULL, NULL, NULL, N'Nhập từ nhà cung cấp Vinamilk & Unilever.', NULL, NULL, DATEADD(MINUTE, -433, SYSUTCDATETIME())),
          (N't3', N'PCK-101', N'TRANSFER', N'CANCELLED', N'b1', N'b3', N'Đỗ Nhật Minh', NULL, NULL, N'Quản lý Nguyễn', N'Số lượng tồn chi nhánh Quận 1 không đủ để chuyển.', NULL, NULL, DATEADD(MINUTE, -2943, SYSUTCDATETIME())),
          (N't4', N'PNK-011', N'IMPORT', N'RECEIVED', NULL, N'b1', N'Lê Bảo Trâm', NULL, NULL, N'Quản lý Nguyễn', NULL, NULL, NULL, DATEADD(MINUTE, -6083, SYSUTCDATETIME())),
          (N't5', N'PNK-010', N'IMPORT', N'RECEIVED', NULL, N'b1', N'Lê Bảo Trâm', NULL, NULL, N'Quản lý Nguyễn', NULL, NULL, NULL, DATEADD(MINUTE, -13328, SYSUTCDATETIME()));

        SET IDENTITY_INSERT dbo.stock_transfer_items ON;
        INSERT INTO dbo.stock_transfer_items (id, transfer_id, item_id, item_name, quantity, unit) VALUES
          (1, N't1', N'i21', N'Nước suối Aquafina 500ml', 10, N'chai'),
          (2, N't1', N'i24', N'Sting dâu 330ml', 5, N'lon'),
          (3, N't2', N'i8', N'Trứng gà hộp 10 quả', 24, N'hộp'),
          (4, N't2', N'i19', N'Khăn giấy Bless You 100 tờ', 12, N'gói'),
          (5, N't3', N'i13', N'Bánh mì sandwich 340g', 5, N'gói'),
          (6, N't4', N'i14', N'Khoai tây chiên Lay''s 40g', 15, N'gói'),
          (7, N't4', N'i20', N'Nước rửa tay Lifebuoy 200ml', 20, N'chai'),
          (8, N't5', N'i10', N'Mì Hảo Hảo tôm chua cay 75g', 60, N'gói');
        SET IDENTITY_INSERT dbo.stock_transfer_items OFF;
      END;
    `,
  },
  {
    service: 'order',
    name: 'StoreOrderDB',
    envKey: 'ORDER_DB_NAME',
    tables: ['orders', 'order_items', 'idempotency_keys'],
    markerTable: 'orders',
    dropOrder: ['order_items', 'orders', 'idempotency_keys'],
    schemaSql: `
      IF OBJECT_ID(N'dbo.orders', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.orders (
          id              NVARCHAR(20)  NOT NULL CONSTRAINT PK_orders PRIMARY KEY,
          code            NVARCHAR(30)  NOT NULL CONSTRAINT UQ_orders_code UNIQUE,
          branch_id       NVARCHAR(20)  NOT NULL,
          cashier_id      NVARCHAR(20)  NULL,
          cashier_name    NVARCHAR(100) NOT NULL,
          customer_id     NVARCHAR(40)  NULL,
          customer_name   NVARCHAR(100) NULL,
          customer_phone  NVARCHAR(20)  NULL,
          voucher_code    NVARCHAR(40)  NULL,
          payment_method  NVARCHAR(30)  NULL,
          status          NVARCHAR(20)  NOT NULL CONSTRAINT DF_orders_status DEFAULT N'PENDING',
          subtotal        INT           NULL,
          discount_amount INT           NOT NULL CONSTRAINT DF_orders_discount DEFAULT 0,
          total_amount    INT           NOT NULL,
          points_earned   INT           NOT NULL CONSTRAINT DF_orders_points DEFAULT 0,
          cancel_reason   NVARCHAR(300) NULL,
          cancelled_at    DATETIME2(0)  NULL,
          created_at      DATETIME2(0)  NOT NULL CONSTRAINT DF_orders_created DEFAULT SYSUTCDATETIME(),
          CONSTRAINT CK_orders_status CHECK (status IN (N'PENDING', N'COMPLETED', N'CANCELLED')),
          CONSTRAINT CK_orders_total CHECK (total_amount >= 0)
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.orders') AND name = N'idx_orders_branch')
        CREATE INDEX idx_orders_branch ON dbo.orders(branch_id);
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.orders') AND name = N'idx_orders_created')
        CREATE INDEX idx_orders_created ON dbo.orders(created_at);

      IF OBJECT_ID(N'dbo.order_items', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.order_items (
          id       NVARCHAR(20)  NOT NULL CONSTRAINT PK_order_items PRIMARY KEY,
          order_id NVARCHAR(20)  NOT NULL,
          sku      NVARCHAR(20)  NULL,
          name     NVARCHAR(200) NOT NULL,
          quantity INT           NOT NULL,
          price    INT           NOT NULL,
          total    INT           NOT NULL,
          CONSTRAINT FK_order_items_order FOREIGN KEY (order_id) REFERENCES dbo.orders(id) ON DELETE CASCADE,
          CONSTRAINT CK_order_items_qty CHECK (quantity > 0),
          CONSTRAINT CK_order_items_price CHECK (price >= 0),
          CONSTRAINT CK_order_items_total CHECK (total >= 0)
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.order_items') AND name = N'idx_order_items_order')
        CREATE INDEX idx_order_items_order ON dbo.order_items(order_id);

      ${IDEMPOTENCY_KEYS_DDL}
    `,
    seedSql: `
      IF NOT EXISTS (SELECT 1 FROM dbo.orders)
      BEGIN
        INSERT INTO dbo.orders (id, code, branch_id, cashier_id, cashier_name, customer_name, customer_phone, status, subtotal, discount_amount, total_amount, points_earned, cancel_reason, cancelled_at, created_at) VALUES
          (N'o1', N'HD-20261202-001', N'b1', N'st1', N'Nguyễn Minh Anh', N'Khách lẻ', NULL, N'COMPLETED', 20000, 0, 20000, 0, NULL, NULL, DATEADD(MINUTE, -281, SYSUTCDATETIME())),
          (N'o2', N'HD-20261202-002', N'b1', N'st2', N'Trần Hoàng Nam', N'Chị Thu Hà', N'0912 888 777', N'PENDING', 21000, 0, 21000, 0, NULL, NULL, DATEADD(MINUTE, -288, SYSUTCDATETIME())),
          (N'o3', N'HD-20261202-003', N'b1', N'st1', N'Nguyễn Minh Anh', N'Anh Quốc Bảo', NULL, N'COMPLETED', 48000, 0, 48000, 0, NULL, NULL, DATEADD(MINUTE, -333, SYSUTCDATETIME())),
          (N'o4', N'HD-20261202-004', N'b1', N'st2', N'Trần Hoàng Nam', N'Khách lẻ', NULL, N'CANCELLED', 10000, 0, 10000, 0, N'Khách đổi ý, không lấy hàng', DATEADD(MINUTE, -371, SYSUTCDATETIME()), DATEADD(MINUTE, -371, SYSUTCDATETIME())),
          (N'o5', N'HD-20261201-018', N'b1', N'st1', N'Nguyễn Minh Anh', N'Anh Duy Khánh', NULL, N'COMPLETED', 42000, 0, 42000, 0, NULL, NULL, DATEADD(MINUTE, -1263, SYSUTCDATETIME())),
          (N'o6', N'HD-20261129-011', N'b1', N'st2', N'Trần Hoàng Nam', N'Chị Mai Linh', N'0938 444 555', N'COMPLETED', 27000, 0, 27000, 0, NULL, NULL, DATEADD(MINUTE, -4338, SYSUTCDATETIME())),
          (N'o7', N'HD-20261126-007', N'b1', N'st1', N'Nguyễn Minh Anh', N'Khách lẻ', NULL, N'COMPLETED', 60000, 0, 60000, 0, NULL, NULL, DATEADD(MINUTE, -8873, SYSUTCDATETIME())),
          (N'o8', N'HD-20261120-004', N'b1', N'st1', N'Nguyễn Minh Anh', N'Anh Tấn Phát', NULL, N'COMPLETED', 52000, 0, 52000, 0, NULL, NULL, DATEADD(MINUTE, -17198, SYSUTCDATETIME())),
          (N'o9', N'HD-20261202-021', N'b2', N'st5', N'Phạm Gia Hân', N'Khách lẻ', NULL, N'COMPLETED', 11000, 0, 11000, 0, NULL, NULL, DATEADD(MINUTE, -308, SYSUTCDATETIME())),
          (N'o10', N'HD-20261202-022', N'b2', N'st5', N'Phạm Gia Hân', N'Anh Hoài An', NULL, N'PENDING', 28000, 0, 28000, 0, NULL, NULL, DATEADD(MINUTE, -378, SYSUTCDATETIME())),
          (N'o11', N'HD-20261202-031', N'b3', N'st6', N'Đỗ Nhật Minh', N'Khách lẻ', NULL, N'COMPLETED', 40000, 0, 40000, 0, NULL, NULL, DATEADD(MINUTE, -388, SYSUTCDATETIME()));

        INSERT INTO dbo.order_items (id, order_id, sku, name, quantity, price, total) VALUES
          (N'oi-1', N'o1', N'SP-006', N'Sữa tươi TH true MILK 220ml', 1, 10000, 10000),
          (N'oi-2', N'o1', N'SP-010', N'Mì Hảo Hảo tôm chua cay 75g', 2, 5000, 10000),
          (N'oi-3', N'o2', N'SP-012', N'Xúc xích Vissan 100g', 1, 14000, 14000),
          (N'oi-4', N'o2', N'SP-007', N'Sữa chua Vinamilk 100g', 1, 7000, 7000),
          (N'oi-5', N'o3', N'SP-002', N'Coca-Cola lon 320ml', 4, 12000, 48000),
          (N'oi-6', N'o4', N'SP-014', N'Khoai tây chiên Lay''s 40g', 1, 10000, 10000),
          (N'oi-7', N'o5', N'SP-005', N'Sting dâu 330ml', 2, 12000, 24000),
          (N'oi-8', N'o5', N'SP-015', N'Bánh quy Oreo 137g', 1, 18000, 18000),
          (N'oi-9', N'o6', N'SP-011', N'Mì Omachi bò 80g', 3, 9000, 27000),
          (N'oi-10', N'o7', N'SP-020', N'Nước rửa tay Lifebuoy 200ml', 2, 30000, 60000),
          (N'oi-11', N'o8', N'SP-013', N'Bánh mì sandwich 340g', 2, 26000, 52000),
          (N'oi-12', N'o9', N'SP-003', N'Trà xanh không độ 500ml', 1, 11000, 11000),
          (N'oi-13', N'o10', N'SP-018', N'Dầu ăn Tường An 300ml', 1, 28000, 28000),
          (N'oi-14', N'o11', N'SP-016', N'Snack Oishi tôm 40g', 2, 9000, 18000),
          (N'oi-15', N'o11', N'SP-017', N'Nước mắm Nam Ngư 300ml', 1, 22000, 22000);
      END;
    `,
  },
  {
    service: 'loyalty',
    name: 'StoreLoyaltyDB',
    envKey: 'LOYALTY_DB_NAME',
    tables: [
      'loyalty_config',
      'loyalty_customers',
      'loyalty_promotions',
      'loyalty_vouchers',
      'loyalty_point_transactions',
      'idempotency_keys',
    ],
    markerTable: 'loyalty_config',
    dropOrder: [
      'loyalty_point_transactions',
      'loyalty_vouchers',
      'loyalty_promotions',
      'loyalty_customers',
      'loyalty_config',
      'idempotency_keys',
    ],
    schemaSql: `
      IF OBJECT_ID(N'dbo.loyalty_config', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.loyalty_config (
          id                 NVARCHAR(20) NOT NULL CONSTRAINT PK_loyalty_config PRIMARY KEY,
          points_per_amount  INT          NOT NULL CONSTRAINT DF_loyalty_ppa DEFAULT 10000,
          silver_threshold   INT          NOT NULL CONSTRAINT DF_loyalty_silver DEFAULT 100,
          gold_threshold     INT          NOT NULL CONSTRAINT DF_loyalty_gold DEFAULT 500,
          platinum_threshold INT          NOT NULL CONSTRAINT DF_loyalty_platinum DEFAULT 1500,
          updated_at         DATETIME2(0) NOT NULL CONSTRAINT DF_loyalty_cfg_updated DEFAULT SYSUTCDATETIME(),
          CONSTRAINT CK_loyalty_ppa CHECK (points_per_amount > 0)
        );
      END;

      IF OBJECT_ID(N'dbo.loyalty_customers', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.loyalty_customers (
          id              NVARCHAR(40)  NOT NULL CONSTRAINT PK_loyalty_customers PRIMARY KEY,
          phone           NVARCHAR(20)  NOT NULL CONSTRAINT UQ_loyalty_customers_phone UNIQUE,
          full_name       NVARCHAR(100) NOT NULL,
          email           NVARCHAR(100) NULL,
          qr_code         NVARCHAR(60)  NOT NULL CONSTRAINT UQ_loyalty_customers_qr UNIQUE,
          current_points  INT           NOT NULL CONSTRAINT DF_loyalty_cur_pts DEFAULT 0,
          lifetime_points INT           NOT NULL CONSTRAINT DF_loyalty_life_pts DEFAULT 0,
          tier            NVARCHAR(20)  NOT NULL CONSTRAINT DF_loyalty_tier DEFAULT N'MEMBER',
          created_at      DATETIME2(0)  NOT NULL CONSTRAINT DF_loyalty_cus_created DEFAULT SYSUTCDATETIME(),
          updated_at      DATETIME2(0)  NOT NULL CONSTRAINT DF_loyalty_cus_updated DEFAULT SYSUTCDATETIME(),
          CONSTRAINT CK_loyalty_cur_pts CHECK (current_points >= 0),
          CONSTRAINT CK_loyalty_life_pts CHECK (lifetime_points >= 0)
        );
      END;

      IF OBJECT_ID(N'dbo.loyalty_promotions', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.loyalty_promotions (
          id                  NVARCHAR(40)  NOT NULL CONSTRAINT PK_loyalty_promotions PRIMARY KEY,
          code                NVARCHAR(40)  NOT NULL CONSTRAINT UQ_loyalty_promotions_code UNIQUE,
          name                NVARCHAR(150) NOT NULL,
          description         NVARCHAR(500) NULL,
          discount_type       NVARCHAR(20)  NOT NULL,
          discount_value      INT           NOT NULL,
          max_discount_amount INT           NULL,
          min_order_amount    INT           NOT NULL CONSTRAINT DF_promo_min_order DEFAULT 0,
          points_cost         INT           NOT NULL CONSTRAINT DF_promo_points_cost DEFAULT 0,
          usage_limit         INT           NULL,
          used_count          INT           NOT NULL CONSTRAINT DF_promo_used_count DEFAULT 0,
          start_date          DATETIME2(0)  NOT NULL,
          end_date            DATETIME2(0)  NOT NULL,
          status              NVARCHAR(20)  NOT NULL CONSTRAINT DF_promo_status DEFAULT N'ACTIVE',
          created_at          DATETIME2(0)  NOT NULL CONSTRAINT DF_promo_created DEFAULT SYSUTCDATETIME(),
          updated_at          DATETIME2(0)  NOT NULL CONSTRAINT DF_promo_updated DEFAULT SYSUTCDATETIME(),
          CONSTRAINT CK_promo_type CHECK (discount_type IN (N'FIXED', N'PERCENT')),
          CONSTRAINT CK_promo_value CHECK (discount_value > 0),
          CONSTRAINT CK_promo_status CHECK (status IN (N'ACTIVE', N'INACTIVE'))
        );
      END;

      IF OBJECT_ID(N'dbo.loyalty_vouchers', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.loyalty_vouchers (
          id                  NVARCHAR(40)  NOT NULL CONSTRAINT PK_loyalty_vouchers PRIMARY KEY,
          code                NVARCHAR(40)  NOT NULL CONSTRAINT UQ_loyalty_vouchers_code UNIQUE,
          customer_id         NVARCHAR(40)  NULL,
          promotion_id        NVARCHAR(40)  NULL,
          title               NVARCHAR(150) NOT NULL,
          discount_type       NVARCHAR(20)  NOT NULL,
          discount_value      INT           NOT NULL,
          max_discount_amount INT           NULL,
          min_order_amount    INT           NOT NULL CONSTRAINT DF_voucher_min_order DEFAULT 0,
          status              NVARCHAR(20)  NOT NULL CONSTRAINT DF_voucher_status DEFAULT N'AVAILABLE',
          used_order_id       NVARCHAR(40)  NULL,
          used_at             DATETIME2(0)  NULL,
          expires_at          DATETIME2(0)  NOT NULL,
          created_at          DATETIME2(0)  NOT NULL CONSTRAINT DF_voucher_created DEFAULT SYSUTCDATETIME(),
          CONSTRAINT CK_voucher_type CHECK (discount_type IN (N'FIXED', N'PERCENT')),
          CONSTRAINT CK_voucher_status CHECK (status IN (N'AVAILABLE', N'USED', N'EXPIRED'))
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.loyalty_vouchers') AND name = N'idx_loyalty_vouchers_customer')
        CREATE INDEX idx_loyalty_vouchers_customer ON dbo.loyalty_vouchers(customer_id, status);

      IF OBJECT_ID(N'dbo.loyalty_point_transactions', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.loyalty_point_transactions (
          id            NVARCHAR(40)  NOT NULL CONSTRAINT PK_loyalty_point_tx PRIMARY KEY,
          customer_id   NVARCHAR(40)  NOT NULL,
          order_id      NVARCHAR(40)  NULL,
          event_id      NVARCHAR(64)  NULL,
          type          NVARCHAR(20)  NOT NULL,
          points        INT           NOT NULL,
          balance_after INT           NOT NULL,
          description   NVARCHAR(300) NULL,
          created_at    DATETIME2(0)  NOT NULL CONSTRAINT DF_loyalty_tx_created DEFAULT SYSUTCDATETIME(),
          CONSTRAINT CK_loyalty_tx_type CHECK (type IN (N'EARN', N'REDEEM', N'ADJUST'))
        );
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.loyalty_point_transactions') AND name = N'idx_loyalty_tx_customer')
        CREATE INDEX idx_loyalty_tx_customer ON dbo.loyalty_point_transactions(customer_id, created_at DESC);
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.loyalty_point_transactions') AND name = N'ux_loyalty_tx_order_earn')
        CREATE UNIQUE INDEX ux_loyalty_tx_order_earn
        ON dbo.loyalty_point_transactions(order_id, type)
        WHERE order_id IS NOT NULL AND type = N'EARN';

      ${IDEMPOTENCY_KEYS_DDL}
    `,
    seedSql: `
      IF NOT EXISTS (SELECT 1 FROM dbo.loyalty_config WHERE id = N'default')
      BEGIN
        INSERT INTO dbo.loyalty_config (id, points_per_amount, silver_threshold, gold_threshold, platinum_threshold)
        VALUES (N'default', 10000, 100, 500, 1500);
      END;

      IF NOT EXISTS (SELECT 1 FROM dbo.loyalty_customers)
      BEGIN
        INSERT INTO dbo.loyalty_customers (id, phone, full_name, email, qr_code, current_points, lifetime_points, tier)
        VALUES
          (N'CUS-001', N'0912888777', N'Chị Thu Hà',   N'thuha@khachhang.vn',   N'QR-CUS-001', 620,  620,  N'GOLD'),
          (N'CUS-002', N'0938444555', N'Chị Mai Linh', N'mailinh@khachhang.vn', N'QR-CUS-002', 180,  230,  N'SILVER'),
          (N'CUS-558', N'0987654321', N'Anh Quốc Bảo', N'quocbao@khachhang.vn', N'QR-CUS-558', 1650, 1800, N'PLATINUM'),
          (N'CUS-003', N'0909000111', N'Anh Minh Khôi', N'minhkhoi@khachhang.vn', N'QR-CUS-003', 45, 45,   N'MEMBER');
      END;

      IF NOT EXISTS (SELECT 1 FROM dbo.loyalty_promotions)
      BEGIN
        INSERT INTO dbo.loyalty_promotions
          (id, code, name, description, discount_type, discount_value, max_discount_amount, min_order_amount, points_cost, usage_limit, used_count, start_date, end_date, status)
        VALUES
          (N'PRM-001', N'GIAM10K', N'Giảm 10.000đ đơn từ 50.000đ', N'Áp dụng mọi chi nhánh cho đơn từ 50.000đ', N'FIXED', 10000, NULL, 50000, 50, 500, 0, DATEADD(DAY, -30, SYSUTCDATETIME()), DATEADD(DAY, 180, SYSUTCDATETIME()), N'ACTIVE'),
          (N'PRM-002', N'GIAM20K', N'Giảm 20.000đ đơn từ 100.000đ', N'Khuyến mãi hóa đơn từ 100.000đ hoặc đổi 100 điểm', N'FIXED', 20000, NULL, 100000, 100, 500, 0, DATEADD(DAY, -30, SYSUTCDATETIME()), DATEADD(DAY, 180, SYSUTCDATETIME()), N'ACTIVE'),
          (N'PRM-003', N'SALE10',  N'Giảm 10% tối đa 30.000đ', N'Giảm 10% cho đơn từ 60.000đ, tối đa 30.000đ', N'PERCENT', 10, 30000, 60000, 80, 300, 0, DATEADD(DAY, -30, SYSUTCDATETIME()), DATEADD(DAY, 180, SYSUTCDATETIME()), N'ACTIVE');
      END;

      IF NOT EXISTS (SELECT 1 FROM dbo.loyalty_vouchers)
      BEGIN
        INSERT INTO dbo.loyalty_vouchers
          (id, code, customer_id, promotion_id, title, discount_type, discount_value, max_discount_amount, min_order_amount, status, expires_at)
        VALUES
          (N'VCH-001', N'VCH-THUHA-10K', N'CUS-001', N'PRM-001', N'Voucher khách Vàng 10.000đ', N'FIXED', 10000, NULL, 30000, N'AVAILABLE', DATEADD(DAY, 60, SYSUTCDATETIME())),
          (N'VCH-002', N'VCH-BAO-20K',   N'CUS-558', N'PRM-002', N'Voucher khách Bạch Kim 20.000đ', N'FIXED', 20000, NULL, 50000, N'AVAILABLE', DATEADD(DAY, 90, SYSUTCDATETIME())),
          (N'VCH-003', N'VCH-LINH-10P',  N'CUS-002', N'PRM-003', N'Voucher giảm 10% (tối đa 30k)', N'PERCENT', 10, 30000, 50000, N'AVAILABLE', DATEADD(DAY, 45, SYSUTCDATETIME()));
      END;
    `,
  },
  {
    service: 'integration',
    name: 'StoreIntegrationDB',
    envKey: 'INTEGRATION_DB_NAME',
    tables: ['invoice_sync_logs', 'idempotency_keys'],
    markerTable: 'invoice_sync_logs',
    dropOrder: ['invoice_sync_logs', 'idempotency_keys'],
    schemaSql: `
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
          SELECT id, ROW_NUMBER() OVER (PARTITION BY idempotency_key ORDER BY created_at DESC, id DESC) AS rn
          FROM dbo.invoice_sync_logs
          WHERE idempotency_key IS NOT NULL AND status = N'SYNCED'
        )
        DELETE FROM dup WHERE rn > 1;
        IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.invoice_sync_logs') AND name = N'ux_invoice_sync_logs_synced')
          CREATE UNIQUE INDEX ux_invoice_sync_logs_synced
          ON dbo.invoice_sync_logs(idempotency_key)
          WHERE idempotency_key IS NOT NULL AND status = N'SYNCED';
      END;

      ${IDEMPOTENCY_KEYS_DDL}
    `,
    seedSql: '',
  },
];

