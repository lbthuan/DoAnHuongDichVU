-- =====================================================================
--  Identity Service — Khởi tạo Database độc lập: IdentityDB (SQL Server 2022)
--  Không có Foreign Key sang database của service khác.
--  Chạy trực tiếp bằng sqlcmd:
--    sqlcmd -S localhost,1433 -U sa -P "<password>" -C -i sql/init.sql
-- =====================================================================

SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

IF DB_ID(N'IdentityDB') IS NULL
BEGIN
  CREATE DATABASE [IdentityDB];
END;
GO

USE [IdentityDB];
GO

-- ---------------------------------------------------------------------
--  1. Bảng chi nhánh (stores)
-- ---------------------------------------------------------------------
IF OBJECT_ID(N'dbo.stores', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.stores (
    id         NVARCHAR(36)  NOT NULL CONSTRAINT PK_stores PRIMARY KEY,
    name       NVARCHAR(150) NOT NULL,
    address    NVARCHAR(300) NOT NULL,
    phone      NVARCHAR(30)  NULL,
    lat        DECIMAL(9, 6) NULL,
    lng        DECIMAL(9, 6) NULL,
    status     NVARCHAR(20)  NOT NULL CONSTRAINT DF_stores_status DEFAULT N'ACTIVE',
    created_at DATETIME2(0)  NOT NULL CONSTRAINT DF_stores_created DEFAULT SYSUTCDATETIME(),
    updated_at DATETIME2(0)  NOT NULL CONSTRAINT DF_stores_updated DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_stores_status CHECK (status IN (N'ACTIVE', N'INACTIVE'))
  );
END;
GO

-- ---------------------------------------------------------------------
--  2. Bảng tài khoản người dùng (users) — 4 vai trò chuẩn
-- ---------------------------------------------------------------------
IF OBJECT_ID(N'dbo.users', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.users (
    id            NVARCHAR(36)  NOT NULL CONSTRAINT PK_users PRIMARY KEY,
    username      NVARCHAR(50)  NOT NULL CONSTRAINT UQ_users_username UNIQUE,
    email         NVARCHAR(120) NOT NULL CONSTRAINT UQ_users_email UNIQUE,
    password_hash NVARCHAR(255) NOT NULL,
    full_name     NVARCHAR(120) NOT NULL,
    phone         NVARCHAR(30)  NULL,
    role          NVARCHAR(20)  NOT NULL,
    store_id      NVARCHAR(36)  NULL,
    status        NVARCHAR(20)  NOT NULL CONSTRAINT DF_users_status DEFAULT N'ACTIVE',
    created_at    DATETIME2(0)  NOT NULL CONSTRAINT DF_users_created DEFAULT SYSUTCDATETIME(),
    updated_at    DATETIME2(0)  NOT NULL CONSTRAINT DF_users_updated DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_users_store FOREIGN KEY (store_id) REFERENCES dbo.stores(id),
    CONSTRAINT CK_users_role CHECK (role IN (N'Admin', N'Manager', N'Cashier', N'Customer')),
    CONSTRAINT CK_users_status CHECK (status IN (N'ACTIVE', N'INACTIVE'))
  );
END;
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE object_id = OBJECT_ID(N'dbo.users') AND name = N'idx_users_store_role'
)
BEGIN
  CREATE INDEX idx_users_store_role ON dbo.users(store_id, role, status);
END;
GO

-- ---------------------------------------------------------------------
--  3. Bảng phiên làm việc (user_sessions) — FR-ID-08, FR-ID-09, BR-ID-03
-- ---------------------------------------------------------------------
IF OBJECT_ID(N'dbo.user_sessions', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.user_sessions (
    id              NVARCHAR(36) NOT NULL CONSTRAINT PK_user_sessions PRIMARY KEY,
    user_id         NVARCHAR(36) NOT NULL,
    store_id        NVARCHAR(36) NULL,
    role            NVARCHAR(20) NOT NULL,
    client_platform NVARCHAR(20) NOT NULL CONSTRAINT DF_sessions_platform DEFAULT N'web',
    login_at        DATETIME2(0) NOT NULL CONSTRAINT DF_sessions_login DEFAULT SYSUTCDATETIME(),
    last_active_at  DATETIME2(0) NOT NULL CONSTRAINT DF_sessions_active DEFAULT SYSUTCDATETIME(),
    logout_at       DATETIME2(0) NULL,
    CONSTRAINT FK_sessions_user FOREIGN KEY (user_id) REFERENCES dbo.users(id),
    CONSTRAINT FK_sessions_store FOREIGN KEY (store_id) REFERENCES dbo.stores(id),
    CONSTRAINT CK_sessions_role CHECK (role IN (N'Admin', N'Manager', N'Cashier', N'Customer')),
    CONSTRAINT CK_sessions_platform CHECK (client_platform IN (N'web', N'mobile'))
  );
END;
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE object_id = OBJECT_ID(N'dbo.user_sessions') AND name = N'idx_user_sessions_onduty'
)
BEGIN
  CREATE INDEX idx_user_sessions_onduty
    ON dbo.user_sessions(store_id, role, logout_at, last_active_at);
END;
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE object_id = OBJECT_ID(N'dbo.user_sessions') AND name = N'idx_user_sessions_user'
)
BEGIN
  CREATE INDEX idx_user_sessions_user
    ON dbo.user_sessions(user_id, logout_at, last_active_at DESC);
END;
GO

-- ---------------------------------------------------------------------
--  4. Bảng Refresh Token (refresh_tokens) — FR-ID-02, FR-ID-10
-- ---------------------------------------------------------------------
IF OBJECT_ID(N'dbo.refresh_tokens', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.refresh_tokens (
    id         NVARCHAR(36)  NOT NULL CONSTRAINT PK_refresh_tokens PRIMARY KEY,
    user_id    NVARCHAR(36)  NOT NULL,
    session_id NVARCHAR(36)  NOT NULL,
    token_hash NVARCHAR(128) NOT NULL CONSTRAINT UQ_refresh_tokens_hash UNIQUE,
    expires_at DATETIME2(0)  NOT NULL,
    revoked_at DATETIME2(0)  NULL,
    created_at DATETIME2(0)  NOT NULL CONSTRAINT DF_refresh_tokens_created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_refresh_user FOREIGN KEY (user_id) REFERENCES dbo.users(id),
    CONSTRAINT FK_refresh_session FOREIGN KEY (session_id)
      REFERENCES dbo.user_sessions(id) ON DELETE CASCADE
  );
END;
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE object_id = OBJECT_ID(N'dbo.refresh_tokens') AND name = N'idx_refresh_tokens_session'
)
BEGIN
  CREATE INDEX idx_refresh_tokens_session ON dbo.refresh_tokens(session_id, revoked_at);
END;
GO

-- ---------------------------------------------------------------------
--  5. Dữ liệu Seed mẫu (mật khẩu mặc định: 123456 — bcrypt cost 10)
-- ---------------------------------------------------------------------
IF NOT EXISTS (SELECT 1 FROM dbo.stores WHERE id = N'b1')
  INSERT INTO dbo.stores (id, name, address, phone, lat, lng, status)
  VALUES (N'b1', N'Chi nhánh Quận 1', N'123 Nguyễn Huệ, P. Bến Nghé, Q.1, TP.HCM', N'028 3822 1111', 10.774400, 106.703600, N'ACTIVE');

IF NOT EXISTS (SELECT 1 FROM dbo.stores WHERE id = N'b2')
  INSERT INTO dbo.stores (id, name, address, phone, lat, lng, status)
  VALUES (N'b2', N'Chi nhánh Quận 3', N'45 Võ Văn Tần, P.6, Q.3, TP.HCM', N'028 3930 2222', 10.777900, 106.689700, N'ACTIVE');

IF NOT EXISTS (SELECT 1 FROM dbo.stores WHERE id = N'b3')
  INSERT INTO dbo.stores (id, name, address, phone, lat, lng, status)
  VALUES (N'b3', N'Chi nhánh Thủ Đức', N'78 Võ Văn Ngân, TP. Thủ Đức, TP.HCM', N'028 3896 3333', 10.850500, 106.765200, N'ACTIVE');
GO

-- Hash bcrypt của "123456": $2a$10$Xj5/9Zk8F7DPA14pbGjnduKSMLDWF2uTxpAv1Ypk0o1H/Ukg.sDxy
IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = N'u1')
  INSERT INTO dbo.users (id, username, email, password_hash, full_name, phone, role, store_id, status)
  VALUES (N'u1', N'admin', N'admin@storeops.vn', N'$2a$10$Xj5/9Zk8F7DPA14pbGjnduKSMLDWF2uTxpAv1Ypk0o1H/Ukg.sDxy', N'Quản lý Nguyễn', N'0900 000 001', N'Admin', NULL, N'ACTIVE');

IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = N'st1')
  INSERT INTO dbo.users (id, username, email, password_hash, full_name, phone, role, store_id, status)
  VALUES (N'st1', N'minhanh', N'minhanh@cuahang.vn', N'$2a$10$Xj5/9Zk8F7DPA14pbGjnduKSMLDWF2uTxpAv1Ypk0o1H/Ukg.sDxy', N'Nguyễn Minh Anh', N'090 123 4567', N'Manager', N'b1', N'ACTIVE');

IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = N'st2')
  INSERT INTO dbo.users (id, username, email, password_hash, full_name, phone, role, store_id, status)
  VALUES (N'st2', N'hoangnam', N'hoangnam@cuahang.vn', N'$2a$10$Xj5/9Zk8F7DPA14pbGjnduKSMLDWF2uTxpAv1Ypk0o1H/Ukg.sDxy', N'Trần Hoàng Nam', N'091 234 5678', N'Cashier', N'b1', N'ACTIVE');

IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = N'st3')
  INSERT INTO dbo.users (id, username, email, password_hash, full_name, phone, role, store_id, status)
  VALUES (N'st3', N'ngocmai', N'ngocmai@cuahang.vn', N'$2a$10$Xj5/9Zk8F7DPA14pbGjnduKSMLDWF2uTxpAv1Ypk0o1H/Ukg.sDxy', N'Lê Ngọc Mai', N'093 345 6789', N'Cashier', N'b1', N'ACTIVE');

IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = N'st4')
  INSERT INTO dbo.users (id, username, email, password_hash, full_name, phone, role, store_id, status)
  VALUES (N'st4', N'tuananh', N'tuananh@cuahang.vn', N'$2a$10$Xj5/9Zk8F7DPA14pbGjnduKSMLDWF2uTxpAv1Ypk0o1H/Ukg.sDxy', N'Phạm Tuấn Anh', N'094 456 7890', N'Cashier', N'b1', N'INACTIVE');

IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = N'st5')
  INSERT INTO dbo.users (id, username, email, password_hash, full_name, phone, role, store_id, status)
  VALUES (N'st5', N'giahan', N'giahan@cuahang.vn', N'$2a$10$Xj5/9Zk8F7DPA14pbGjnduKSMLDWF2uTxpAv1Ypk0o1H/Ukg.sDxy', N'Phạm Gia Hân', N'090 911 1222', N'Manager', N'b2', N'ACTIVE');

IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = N'st6')
  INSERT INTO dbo.users (id, username, email, password_hash, full_name, phone, role, store_id, status)
  VALUES (N'st6', N'nhatminh', N'nhatminh@cuahang.vn', N'$2a$10$Xj5/9Zk8F7DPA14pbGjnduKSMLDWF2uTxpAv1Ypk0o1H/Ukg.sDxy', N'Đỗ Nhật Minh', N'091 833 3444', N'Cashier', N'b3', N'ACTIVE');

IF NOT EXISTS (SELECT 1 FROM dbo.users WHERE id = N'cus1')
  INSERT INTO dbo.users (id, username, email, password_hash, full_name, phone, role, store_id, status)
  VALUES (N'cus1', N'thuha', N'thuha@khachhang.vn', N'$2a$10$Xj5/9Zk8F7DPA14pbGjnduKSMLDWF2uTxpAv1Ypk0o1H/Ukg.sDxy', N'Nguyễn Thu Hà', N'0912 888 777', N'Customer', NULL, N'ACTIVE');
GO

-- Phiên mẫu: st2 đang trong ca (< 30 phút), st3 đã hết hạn heartbeat (> 30 phút)
IF NOT EXISTS (SELECT 1 FROM dbo.user_sessions WHERE id = N'ses_seed_onduty_st2')
  INSERT INTO dbo.user_sessions (id, user_id, store_id, role, client_platform, login_at, last_active_at, logout_at)
  VALUES (
    N'ses_seed_onduty_st2',
    N'st2',
    N'b1',
    N'Cashier',
    N'web',
    DATEADD(MINUTE, -20, SYSUTCDATETIME()),
    DATEADD(MINUTE, -3, SYSUTCDATETIME()),
    NULL
  );

IF NOT EXISTS (SELECT 1 FROM dbo.user_sessions WHERE id = N'ses_seed_expired_st3')
  INSERT INTO dbo.user_sessions (id, user_id, store_id, role, client_platform, login_at, last_active_at, logout_at)
  VALUES (
    N'ses_seed_expired_st3',
    N'st3',
    N'b1',
    N'Cashier',
    N'web',
    DATEADD(MINUTE, -90, SYSUTCDATETIME()),
    DATEADD(MINUTE, -45, SYSUTCDATETIME()),
    NULL
  );
GO

