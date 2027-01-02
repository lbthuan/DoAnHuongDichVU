/**
 * Migration M7: tách danh mục thành bảng `categories` riêng.
 * - Tạo bảng `categories` (id, name duy nhất không phân biệt hoa thường, created_at, updated_at).
 * - Lấy các danh mục đang có trong `products.category` đưa vào `categories`.
 * - Thêm cột `products.category_id` (khóa ngoại) và gán theo tên danh mục.
 * - Giữ cột `products.category` text để app cũ vẫn đọc được; code mới đồng bộ hai cột.
 * Chạy lại nhiều lần không lỗi, không phá dữ liệu.
 */
export const ensureCategoriesSchema = async (pool) => {
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.categories', N'U') IS NULL
    BEGIN
      CREATE TABLE dbo.categories (
        id          NVARCHAR(20) NOT NULL CONSTRAINT PK_categories PRIMARY KEY,
        name        NVARCHAR(50) NOT NULL,
        description NVARCHAR(200) NULL,
        created_at  DATETIME2(0) NOT NULL CONSTRAINT DF_categories_created DEFAULT SYSUTCDATETIME(),
        updated_at  DATETIME2(0) NOT NULL CONSTRAINT DF_categories_updated DEFAULT SYSUTCDATETIME()
      );
    END;

    IF NOT EXISTS (
      SELECT 1 FROM sys.indexes
      WHERE object_id = OBJECT_ID(N'dbo.categories') AND name = N'ux_categories_name'
    )
      CREATE UNIQUE INDEX ux_categories_name ON dbo.categories(name);

    INSERT INTO dbo.categories (id, name)
    SELECT
      N'cat-' + LEFT(REPLACE(CONVERT(NVARCHAR(36), NEWID()), N'-', N''), 12),
      src.name
    FROM (
      SELECT MIN(LTRIM(RTRIM(p.category))) AS name
      FROM dbo.products p
      WHERE p.category IS NOT NULL
        AND LTRIM(RTRIM(p.category)) <> N''
      GROUP BY LOWER(LTRIM(RTRIM(p.category)))
    ) src
    WHERE NOT EXISTS (
      SELECT 1 FROM dbo.categories c
      WHERE LOWER(c.name) = LOWER(src.name)
    );

    IF COL_LENGTH(N'dbo.categories', N'description') IS NULL
      ALTER TABLE dbo.categories ADD description NVARCHAR(200) NULL;

    IF COL_LENGTH(N'dbo.products', N'category_id') IS NULL
      ALTER TABLE dbo.products ADD category_id NVARCHAR(20) NULL;

    UPDATE p
    SET p.category_id = c.id
    FROM dbo.products p
    JOIN dbo.categories c ON LOWER(c.name) = LOWER(LTRIM(RTRIM(p.category)))
    WHERE p.category_id IS NULL;

    IF NOT EXISTS (
      SELECT 1 FROM sys.foreign_keys
      WHERE name = N'FK_products_category'
        AND parent_object_id = OBJECT_ID(N'dbo.products')
    )
      ALTER TABLE dbo.products ADD CONSTRAINT FK_products_category
        FOREIGN KEY (category_id) REFERENCES dbo.categories(id);

    IF NOT EXISTS (
      SELECT 1 FROM sys.indexes
      WHERE object_id = OBJECT_ID(N'dbo.products') AND name = N'idx_products_category_id'
    )
      CREATE INDEX idx_products_category_id ON dbo.products(category_id);
  `);
};
