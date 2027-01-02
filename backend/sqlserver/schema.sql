-- =====================================================================
--  Store Manager — schema SQL Server (database: StoreApp)
--  Chạy: sqlcmd -S 127.0.0.1,1433 -E -d StoreApp -i backend/sqlserver/schema.sql
--  Tương đương backend/db/schema.sql (bản SQLite của backend).
-- =====================================================================

SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

-- Xoá theo thứ tự phụ thuộc (chạy lại được nhiều lần)
DROP TABLE IF EXISTS dbo.invoice_sync_logs;
DROP VIEW IF EXISTS dbo.inventory_detail;
DROP TABLE IF EXISTS dbo.expired_disposal_evidence;
DROP TABLE IF EXISTS dbo.expired_disposals;
DROP TABLE IF EXISTS dbo.expired_disposal_drafts;
DROP TABLE IF EXISTS dbo.stock_audit_items;
DROP TABLE IF EXISTS dbo.stock_audits;
DROP TABLE IF EXISTS dbo.inventory_lots;
DROP TABLE IF EXISTS dbo.stock_transfer_shortage_lines;
DROP TABLE IF EXISTS dbo.stock_transfer_items;
DROP TABLE IF EXISTS dbo.stock_transfers;
DROP TABLE IF EXISTS dbo.order_items;
DROP TABLE IF EXISTS dbo.orders;
DROP TABLE IF EXISTS dbo.inventory;
DROP TABLE IF EXISTS dbo.loyalty_point_transactions;
DROP TABLE IF EXISTS dbo.loyalty_vouchers;
DROP TABLE IF EXISTS dbo.loyalty_promotions;
DROP TABLE IF EXISTS dbo.loyalty_customers;
DROP TABLE IF EXISTS dbo.loyalty_config;
DROP TABLE IF EXISTS dbo.idempotency_keys;
DROP TABLE IF EXISTS dbo.user_sessions;
DROP TABLE IF EXISTS dbo.notifications;
DROP TABLE IF EXISTS dbo.purchase_drafts;
DROP TABLE IF EXISTS dbo.staff_branch_assignments;
DROP TABLE IF EXISTS dbo.staff_permissions;
DROP TABLE IF EXISTS dbo.accounts;
DROP TABLE IF EXISTS dbo.products;
DROP TABLE IF EXISTS dbo.categories;
DROP TABLE IF EXISTS dbo.staff;
DROP TABLE IF EXISTS dbo.revenue_points;
DROP TABLE IF EXISTS dbo.dashboard_overviews;
DROP TABLE IF EXISTS dbo.branches;
DROP TABLE IF EXISTS dbo.app_migrations;
GO

-- ---------------------------------------------------------------------
--  Chi nhánh
-- ---------------------------------------------------------------------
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
GO

-- ---------------------------------------------------------------------
--  Sản phẩm (giá VND, ngưỡng cảnh báo sắp hết, file ảnh theo SKU)
-- ---------------------------------------------------------------------
CREATE TABLE dbo.categories (
  id          NVARCHAR(20) NOT NULL CONSTRAINT PK_categories PRIMARY KEY,
  name        NVARCHAR(50) NOT NULL,
  description NVARCHAR(200) NULL,
  created_at  DATETIME2(0) NOT NULL CONSTRAINT DF_categories_created DEFAULT SYSUTCDATETIME(),
  updated_at  DATETIME2(0) NOT NULL CONSTRAINT DF_categories_updated DEFAULT SYSUTCDATETIME()
);
GO
CREATE UNIQUE INDEX ux_categories_name ON dbo.categories(name);
GO

CREATE TABLE dbo.products (
  sku           NVARCHAR(20)  NOT NULL CONSTRAINT PK_products PRIMARY KEY,
  name          NVARCHAR(200) NOT NULL,
  category      NVARCHAR(50)  NOT NULL,
  unit          NVARCHAR(20)  NOT NULL,
  price         INT           NOT NULL,
  cost_price    INT           NULL,
  barcode       NVARCHAR(50)  NULL,
  capacity_weight NVARCHAR(80) NULL,
  appearance_description NVARCHAR(300) NULL,
  image_mime_type NVARCHAR(50) NULL,
  image_base64 NVARCHAR(MAX) NULL,
  min_threshold INT           NOT NULL CONSTRAINT DF_products_min DEFAULT 10,
  image_file    NVARCHAR(50)  NULL,
  created_at    DATETIME2(0)  NOT NULL CONSTRAINT DF_products_created DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_products_price CHECK (price >= 0),
  CONSTRAINT CK_products_cost_price CHECK (cost_price IS NULL OR cost_price >= 0),
  CONSTRAINT CK_products_min CHECK (min_threshold >= 0)
);
GO
-- SQL Server coi nhiều NULL là trùng nhau, nên chỉ đánh unique cho barcode có giá trị.
CREATE UNIQUE INDEX ux_products_barcode ON dbo.products(barcode) WHERE barcode IS NOT NULL;
GO

-- ---------------------------------------------------------------------
--  Tồn kho theo chi nhánh — (branch_id, sku) duy nhất
-- ---------------------------------------------------------------------
CREATE TABLE dbo.inventory (
  id         NVARCHAR(20) NOT NULL CONSTRAINT PK_inventory PRIMARY KEY,
  branch_id  NVARCHAR(20) NOT NULL,
  sku        NVARCHAR(20) NOT NULL,
  quantity   INT          NOT NULL CONSTRAINT DF_inventory_qty DEFAULT 0,
  updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_inventory_updated DEFAULT SYSUTCDATETIME(),
  CONSTRAINT UQ_inventory_branch_sku UNIQUE (branch_id, sku),
  CONSTRAINT FK_inventory_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id),
  CONSTRAINT FK_inventory_product FOREIGN KEY (sku) REFERENCES dbo.products(sku),
  CONSTRAINT CK_inventory_qty CHECK (quantity >= 0)
);
GO
CREATE INDEX idx_inventory_branch ON dbo.inventory(branch_id);
CREATE INDEX idx_inventory_sku ON dbo.inventory(sku);
GO

-- ---------------------------------------------------------------------
--  Đơn hàng & dòng hàng
-- ---------------------------------------------------------------------
CREATE TABLE dbo.orders (
  id             NVARCHAR(20)  NOT NULL CONSTRAINT PK_orders PRIMARY KEY,
  code           NVARCHAR(30)  NOT NULL CONSTRAINT UQ_orders_code UNIQUE,
  branch_id      NVARCHAR(20)  NOT NULL,
  cashier_id     NVARCHAR(20)  NULL,
  cashier_name   NVARCHAR(100) NOT NULL,
  customer_name  NVARCHAR(100) NULL,
  customer_phone NVARCHAR(20)  NULL,
  status         NVARCHAR(20)  NOT NULL CONSTRAINT DF_orders_status DEFAULT N'PENDING',
  total_amount   INT           NOT NULL,
  cancel_reason  NVARCHAR(300) NULL,
  cancelled_at   DATETIME2(0)  NULL,
  created_at     DATETIME2(0)  NOT NULL,
  CONSTRAINT FK_orders_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id),
  CONSTRAINT CK_orders_status CHECK (status IN (N'PENDING', N'COMPLETED', N'CANCELLED')),
  CONSTRAINT CK_orders_total CHECK (total_amount >= 0)
);
GO
CREATE INDEX idx_orders_branch ON dbo.orders(branch_id);
CREATE INDEX idx_orders_created ON dbo.orders(created_at);
GO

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
GO
CREATE INDEX idx_order_items_order ON dbo.order_items(order_id);
GO

-- ---------------------------------------------------------------------
--  Phiếu kho: IMPORT (nhập NCC) hoặc TRANSFER (chuyển chi nhánh)
-- ---------------------------------------------------------------------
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
  CONSTRAINT FK_transfers_from FOREIGN KEY (from_branch_id) REFERENCES dbo.branches(id),
  CONSTRAINT FK_transfers_to FOREIGN KEY (to_branch_id) REFERENCES dbo.branches(id),
  CONSTRAINT CK_transfers_type CHECK (type IN (N'IMPORT', N'TRANSFER')),
  CONSTRAINT CK_transfers_status CHECK (status IN (N'PENDING', N'APPROVED', N'RECEIVED', N'SHORTAGE', N'CANCELLED', N'REJECTED'))
);
GO
CREATE INDEX idx_transfers_to ON dbo.stock_transfers(to_branch_id);
CREATE INDEX idx_transfers_from ON dbo.stock_transfers(from_branch_id);
GO

CREATE TABLE dbo.stock_transfer_items (
  id          INT           NOT NULL IDENTITY(1, 1) CONSTRAINT PK_transfer_items PRIMARY KEY,
  transfer_id NVARCHAR(20)  NOT NULL,
  item_id     NVARCHAR(20)  NOT NULL,
  item_name   NVARCHAR(200) NOT NULL,
  quantity    INT           NOT NULL,
  unit        NVARCHAR(20)  NOT NULL,
  import_price INT          NULL,
  expiry_date DATE          NULL,
  CONSTRAINT FK_transfer_items_transfer FOREIGN KEY (transfer_id)
    REFERENCES dbo.stock_transfers(id) ON DELETE CASCADE,
  CONSTRAINT CK_transfer_items_qty CHECK (quantity > 0),
  CONSTRAINT CK_transfer_items_import_price CHECK (import_price IS NULL OR import_price >= 0)
);
GO
CREATE INDEX idx_transfer_items_transfer ON dbo.stock_transfer_items(transfer_id);
GO

-- ---------------------------------------------------------------------
--  Tá»“n theo lÃ´: giÃºp trÃ¹ng SKU váº«n theo dÃµi Ä‘Æ°á»£c háº¡n dÃ¹ng riÃªng
-- ---------------------------------------------------------------------
CREATE TABLE dbo.inventory_lots (
  id                  NVARCHAR(40) NOT NULL CONSTRAINT PK_inventory_lots PRIMARY KEY,
  branch_id           NVARCHAR(20) NOT NULL,
  sku                 NVARCHAR(20) NOT NULL,
  source_transfer_id  NVARCHAR(20) NULL,
  received_quantity   INT NOT NULL,
  remaining_quantity  INT NOT NULL,
  expiry_date         DATE NULL,
  created_at          DATETIME2(0) NOT NULL CONSTRAINT DF_inventory_lots_created DEFAULT SYSUTCDATETIME(),
  CONSTRAINT FK_inventory_lots_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id),
  CONSTRAINT FK_inventory_lots_product FOREIGN KEY (sku) REFERENCES dbo.products(sku),
  CONSTRAINT FK_inventory_lots_receipt FOREIGN KEY (source_transfer_id) REFERENCES dbo.stock_transfers(id),
  CONSTRAINT CK_inventory_lots_received CHECK (received_quantity > 0),
  CONSTRAINT CK_inventory_lots_remaining CHECK (remaining_quantity >= 0 AND remaining_quantity <= received_quantity)
);
GO
CREATE INDEX idx_inventory_lots_expiry ON dbo.inventory_lots(branch_id, sku, expiry_date, remaining_quantity);
GO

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
GO

-- ---------------------------------------------------------------------
--  Nhân viên & tài khoản
-- ---------------------------------------------------------------------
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
GO
CREATE INDEX idx_staff_branch ON dbo.staff(branch_id);
GO

CREATE TABLE dbo.staff_branch_assignments (
  staff_id   NVARCHAR(20) NOT NULL,
  branch_id  NVARCHAR(20) NOT NULL,
  CONSTRAINT PK_staff_branch_assignments PRIMARY KEY (staff_id, branch_id),
  CONSTRAINT FK_staff_branch_assignments_staff FOREIGN KEY (staff_id)
    REFERENCES dbo.staff(id) ON DELETE CASCADE,
  CONSTRAINT FK_staff_branch_assignments_branch FOREIGN KEY (branch_id)
    REFERENCES dbo.branches(id)
);
GO
CREATE INDEX idx_staff_branch_assignments_branch
  ON dbo.staff_branch_assignments(branch_id, staff_id);
GO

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
GO

-- Mật khẩu KHÔNG lưu dạng thô: password_hash = scrypt$<salt>$<hash>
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
GO

-- ---------------------------------------------------------------------
--  Nháp phiếu nhập hàng (lưu theo tài khoản, còn sau khi đăng xuất)
-- ---------------------------------------------------------------------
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
GO
CREATE INDEX idx_purchase_drafts_owner
  ON dbo.purchase_drafts(created_by_user_id, updated_at DESC);
GO

-- ---------------------------------------------------------------------
--  Thông báo theo từng tài khoản nhận
-- ---------------------------------------------------------------------
-- ---------------------------------------------------------------------
--  Phiên đăng nhập (heartbeat / logout / on-duty)
-- ---------------------------------------------------------------------
CREATE TABLE dbo.user_sessions (
  id              NVARCHAR(40)  NOT NULL CONSTRAINT PK_user_sessions PRIMARY KEY,
  user_id         NVARCHAR(20)  NOT NULL,
  store_id        NVARCHAR(20)  NULL,
  role            NVARCHAR(20)  NOT NULL,
  client_platform NVARCHAR(20)  NOT NULL,
  login_at        DATETIME2(0)  NOT NULL,
  last_active_at  DATETIME2(0)  NOT NULL,
  logout_at       DATETIME2(0)  NULL,
  CONSTRAINT FK_user_sessions_user FOREIGN KEY (user_id) REFERENCES dbo.accounts (user_id)
);
GO

CREATE TABLE dbo.notifications (
  id                  NVARCHAR(40)  NOT NULL CONSTRAINT PK_notifications PRIMARY KEY,
  recipient_user_id   NVARCHAR(20)  NOT NULL,
  type                NVARCHAR(30)  NOT NULL,
  title               NVARCHAR(150) NOT NULL,
  message             NVARCHAR(500) NOT NULL,
  target_path         NVARCHAR(300) NULL,
  entity_type         NVARCHAR(30)  NULL,
  entity_id           NVARCHAR(40)  NULL,
  idempotency_key     NVARCHAR(100) NULL,
  is_read             BIT           NOT NULL CONSTRAINT DF_notifications_is_read DEFAULT 0,
  read_at             DATETIME2(0)  NULL,
  created_at          DATETIME2(0)  NOT NULL CONSTRAINT DF_notifications_created DEFAULT SYSUTCDATETIME(),
  CONSTRAINT FK_notifications_recipient FOREIGN KEY (recipient_user_id)
    REFERENCES dbo.accounts(user_id) ON DELETE CASCADE,
  CONSTRAINT CK_notifications_read CHECK (
    (is_read = 0 AND read_at IS NULL) OR (is_read = 1 AND read_at IS NOT NULL)
  )
);
GO
CREATE INDEX idx_notifications_recipient_created
  ON dbo.notifications(recipient_user_id, created_at DESC, id DESC);
GO
CREATE INDEX idx_notifications_recipient_unread
  ON dbo.notifications(recipient_user_id, is_read, created_at DESC);
GO
CREATE UNIQUE INDEX ux_notifications_recipient_idempotency
  ON dbo.notifications(recipient_user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
GO

-- ---------------------------------------------------------------------
--  Phiáº¿u hÃ ng háº¿t háº¡n + áº£nh minh chá»©ng (Base64 trong NVARCHAR(MAX))
-- ---------------------------------------------------------------------
CREATE TABLE dbo.expired_disposals (
  id                  NVARCHAR(40) NOT NULL CONSTRAINT PK_expired_disposals PRIMARY KEY,
  code                NVARCHAR(40) NOT NULL CONSTRAINT UQ_expired_disposals_code UNIQUE,
  branch_id           NVARCHAR(20) NOT NULL,
  lot_id              NVARCHAR(40) NULL,
  sku                 NVARCHAR(20) NOT NULL,
  product_name        NVARCHAR(200) NOT NULL,
  quantity            INT NOT NULL,
  unit                NVARCHAR(20) NOT NULL,
  expiry_date         DATE NULL,
  reason              NVARCHAR(30) NOT NULL CONSTRAINT DF_expired_disposals_reason DEFAULT N'EXPIRED',
  note                NVARCHAR(500) NULL,
  created_by_user_id  NVARCHAR(20) NOT NULL,
  created_by_name     NVARCHAR(100) NOT NULL,
  created_at          DATETIME2(0) NOT NULL CONSTRAINT DF_expired_disposals_created DEFAULT SYSUTCDATETIME(),
  CONSTRAINT FK_expired_disposals_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id),
  CONSTRAINT FK_expired_disposals_lot FOREIGN KEY (lot_id) REFERENCES dbo.inventory_lots(id),
  CONSTRAINT FK_expired_disposals_product FOREIGN KEY (sku) REFERENCES dbo.products(sku),
  CONSTRAINT FK_expired_disposals_account FOREIGN KEY (created_by_user_id) REFERENCES dbo.accounts(user_id),
  CONSTRAINT CK_expired_disposals_quantity CHECK (quantity > 0),
  CONSTRAINT CK_expired_disposals_reason CHECK (reason = N'EXPIRED')
);
GO
CREATE INDEX idx_expired_disposals_branch_created ON dbo.expired_disposals(branch_id, created_at DESC, id DESC);
GO

CREATE TABLE dbo.expired_disposal_evidence (
  id            NVARCHAR(40) NOT NULL CONSTRAINT PK_expired_disposal_evidence PRIMARY KEY,
  disposal_id   NVARCHAR(40) NOT NULL,
  file_name     NVARCHAR(200) NOT NULL,
  mime_type     NVARCHAR(50) NOT NULL,
  data_base64   NVARCHAR(MAX) NOT NULL,
  created_at    DATETIME2(0) NOT NULL CONSTRAINT DF_expired_disposal_evidence_created DEFAULT SYSUTCDATETIME(),
  CONSTRAINT FK_expired_disposal_evidence_disposal FOREIGN KEY (disposal_id)
    REFERENCES dbo.expired_disposals(id) ON DELETE CASCADE
);
GO
CREATE INDEX idx_expired_disposal_evidence_disposal ON dbo.expired_disposal_evidence(disposal_id);
GO

-- Nháp phiếu hủy hàng hết hạn, lưu theo tài khoản người tạo.
CREATE TABLE dbo.expired_disposal_drafts (
  id                 NVARCHAR(40) NOT NULL CONSTRAINT PK_expired_disposal_drafts PRIMARY KEY,
  branch_id          NVARCHAR(20) NOT NULL,
  sku                NVARCHAR(20) NOT NULL,
  created_by_user_id NVARCHAR(20) NOT NULL,
  payload            NVARCHAR(MAX) NOT NULL,
  updated_at         DATETIME2(0) NOT NULL CONSTRAINT DF_expired_disposal_drafts_updated DEFAULT SYSUTCDATETIME(),
  CONSTRAINT FK_expired_disposal_drafts_branch FOREIGN KEY (branch_id) REFERENCES dbo.branches(id),
  CONSTRAINT FK_expired_disposal_drafts_product FOREIGN KEY (sku) REFERENCES dbo.products(sku),
  CONSTRAINT FK_expired_disposal_drafts_account FOREIGN KEY (created_by_user_id)
    REFERENCES dbo.accounts(user_id) ON DELETE CASCADE
);
GO
CREATE INDEX idx_expired_disposal_drafts_user
  ON dbo.expired_disposal_drafts(created_by_user_id, updated_at DESC);
GO

-- ---------------------------------------------------------------------
--  Dashboard
-- ---------------------------------------------------------------------
CREATE TABLE dbo.dashboard_overviews (
  period                 NVARCHAR(20) NOT NULL CONSTRAINT PK_dashboard_overviews PRIMARY KEY,
  today_revenue          INT          NOT NULL,
  yesterday_revenue      INT          NOT NULL,
  revenue_change_percent DECIMAL(6,2) NOT NULL,
  today_order_count      INT          NOT NULL,
  active_staff_count     INT          NOT NULL,
  low_stock_item_count   INT          NOT NULL,
  profit_amount          INT          NOT NULL,
  order_count_delta      INT          NOT NULL,
  CONSTRAINT CK_dashboard_period CHECK (period IN (N'TODAY', N'THIS_WEEK', N'THIS_MONTH'))
);
GO

CREATE TABLE dbo.revenue_points (
  id             INT           NOT NULL IDENTITY(1, 1) CONSTRAINT PK_revenue_points PRIMARY KEY,
  day_label      NVARCHAR(10)  NOT NULL,
  value          DECIMAL(6,2)  NOT NULL,
  height_percent INT           NOT NULL,
  is_active      BIT           NOT NULL CONSTRAINT DF_revenue_active DEFAULT 0,
  position       INT           NOT NULL,
  CONSTRAINT CK_revenue_height CHECK (height_percent BETWEEN 0 AND 100),
  CONSTRAINT CK_revenue_active CHECK (is_active IN (0, 1))
);
GO

-- ---------------------------------------------------------------------
--  Log đồng bộ hoá đơn điện tử (SOAP giả lập, Bạn B 2026-12-18)
-- ---------------------------------------------------------------------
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
GO
CREATE INDEX idx_invoice_sync_logs_created ON dbo.invoice_sync_logs(created_at DESC, id DESC);
GO
CREATE INDEX idx_invoice_sync_logs_idem ON dbo.invoice_sync_logs(idempotency_key, status);
GO

-- ---------------------------------------------------------------------
--  View tra cứu tồn kho kèm sản phẩm & cảnh báo sắp hết
-- ---------------------------------------------------------------------
CREATE VIEW dbo.inventory_detail AS
SELECT
  i.id          AS inventory_id,
  i.branch_id,
  b.name        AS branch_name,
  i.sku,
  p.name        AS product_name,
  p.category,
  p.unit,
  p.price,
  i.quantity    AS current_stock,
  p.min_threshold,
  CAST(CASE WHEN i.quantity <= p.min_threshold THEN 1 ELSE 0 END AS BIT) AS is_low_stock
FROM dbo.inventory i
JOIN dbo.products p ON p.sku = i.sku
JOIN dbo.branches b ON b.id = i.branch_id;
GO

PRINT N'StoreApp: đã tạo schema.';
GO
