/**
 * Migration không phá huỷ cho luồng Bán hàng POS (/api/v1/orders),
 * Khuyến mãi & Khách hàng thân thiết (/api/v1/loyalty), Idempotency-Key
 * và phiên làm việc Heartbeat (/api/v1/auth/heartbeat).
 *
 * - `ensureLoyaltyOnlySchema(pool)`: dùng cho Loyalty Service khi tách 6 DB (`StoreLoyaltyDB`).
 * - `ensurePosAndLoyaltySchema(pool)`: dùng cho chế độ 1 DB cũ (`StoreApp`).
 */

const createIdempotencyKeysTable = (pool) =>
  pool.request().query(`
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

const createLoyaltyTablesAndSeed = async (pool) => {
  await pool.request().query(`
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
      CREATE INDEX idx_loyalty_vouchers_customer ON dbo.loyalty_vouchers(customer_id, status);
    END;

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
      CREATE INDEX idx_loyalty_tx_customer ON dbo.loyalty_point_transactions(customer_id, created_at DESC);
      CREATE UNIQUE INDEX ux_loyalty_tx_order_earn
        ON dbo.loyalty_point_transactions(order_id, type)
        WHERE order_id IS NOT NULL AND type = N'EARN';
    END;
  `);

  await pool.request().query(`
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
  `);
};

/** Chỉ khởi tạo schema & dữ liệu của Loyalty Service (`StoreLoyaltyDB`). */
export const ensureLoyaltyOnlySchema = async (pool) => {
  await createIdempotencyKeysTable(pool);
  await createLoyaltyTablesAndSeed(pool);
};

/** Migration đầy đủ cho chế độ 1 DB cũ (`StoreApp`). */
export const ensurePosAndLoyaltySchema = async (pool) => {
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.products', N'U') IS NOT NULL
       AND COL_LENGTH(N'dbo.products', N'status') IS NULL
      ALTER TABLE dbo.products ADD status NVARCHAR(20) NOT NULL
        CONSTRAINT DF_products_status DEFAULT N'ACTIVE';

    IF OBJECT_ID(N'dbo.orders', N'U') IS NOT NULL
    BEGIN
      IF COL_LENGTH(N'dbo.orders', N'customer_id') IS NULL
        ALTER TABLE dbo.orders ADD customer_id NVARCHAR(40) NULL;
      IF COL_LENGTH(N'dbo.orders', N'voucher_code') IS NULL
        ALTER TABLE dbo.orders ADD voucher_code NVARCHAR(40) NULL;
      IF COL_LENGTH(N'dbo.orders', N'payment_method') IS NULL
        ALTER TABLE dbo.orders ADD payment_method NVARCHAR(30) NULL;
      IF COL_LENGTH(N'dbo.orders', N'subtotal') IS NULL
        ALTER TABLE dbo.orders ADD subtotal INT NULL;
      IF COL_LENGTH(N'dbo.orders', N'discount_amount') IS NULL
        ALTER TABLE dbo.orders ADD discount_amount INT NOT NULL
          CONSTRAINT DF_orders_discount DEFAULT 0;
      IF COL_LENGTH(N'dbo.orders', N'points_earned') IS NULL
        ALTER TABLE dbo.orders ADD points_earned INT NOT NULL
          CONSTRAINT DF_orders_points DEFAULT 0;
    END;
  `);

  await createIdempotencyKeysTable(pool);

  await pool.request().query(`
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
        logout_at       DATETIME2(0) NULL
      );
      CREATE INDEX idx_user_sessions_user ON dbo.user_sessions(user_id, logout_at, last_active_at DESC);
      CREATE INDEX idx_user_sessions_store ON dbo.user_sessions(store_id, logout_at, last_active_at DESC);
    END;
  `);

  await createLoyaltyTablesAndSeed(pool);
};
