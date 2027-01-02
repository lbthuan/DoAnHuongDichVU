/**
 * Khởi tạo 6 Database tách riêng cho kiến trúc SOA trên SQL Server (NFR-06, NFR-12):
 *   StoreIdentityDB, StoreCatalogDB, StoreInventoryDB,
 *   StoreOrderDB, StoreLoyaltyDB, StoreIntegrationDB.
 *
 * Cách chạy:
 *   npm run db:init:soa           (chỉ tạo bảng/seed khi chưa có)
 *   npm run db:reset:soa          (xoá & tạo lại toàn bộ 6 DB từ đầu)
 *   node sqlserver/init-microservices.mjs --wait
 */
import sql from 'mssql';
import { config } from '../src/config.mjs';
import { MICROSERVICE_DATABASES } from './microservices-schema.mjs';

const reset = process.argv.includes('--reset');
const waitReady = process.argv.includes('--wait') || process.env.SQL_WAIT_READY === 'true';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const makePoolConfig = (database) => ({
  server: config.sql.server,
  port: config.sql.port,
  database,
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
});

const connectMasterWithRetry = async () => {
  const maxAttempts = waitReady ? 60 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await new sql.ConnectionPool(makePoolConfig('master')).connect();
    } catch (err) {
      if (attempt === maxAttempts) throw err;
      console.log(
        `[db:init:soa] Đang chờ SQL Server ${config.sql.server}:${config.sql.port} (${attempt}/${maxAttempts})...`
      );
      await sleep(2000);
    }
  }
};

const ensureDbExists = async (masterPool, dbName) => {
  await masterPool
    .request()
    .input('dbName', sql.NVarChar(128), dbName)
    .query(`
      IF DB_ID(@dbName) IS NULL
      BEGIN
        DECLARE @sql NVARCHAR(MAX) = N'CREATE DATABASE [' + REPLACE(@dbName, N']', N']]') + N']';
        EXEC(@sql);
      END;
    `);
};

const tableExists = async (pool, tableName) => {
  const res = await pool
    .request()
    .input('name', sql.NVarChar(128), tableName)
    .query('SELECT 1 AS ok FROM sys.tables WHERE name = @name');
  return res.recordset.length > 0;
};

const masterPool = await connectMasterWithRetry();
try {
  for (const spec of MICROSERVICE_DATABASES) {
    const dbName = config.serviceDatabases?.[spec.service] || spec.name;
    await ensureDbExists(masterPool, dbName);
    const pool = await new sql.ConnectionPool(makePoolConfig(dbName)).connect();

    try {
      if (reset) {
        for (const table of spec.dropOrder) {
          await pool
            .request()
            .batch(`IF OBJECT_ID(N'dbo.${table}', N'U') IS NOT NULL DROP TABLE dbo.${table};`);
        }
      }

      const existingTablesRes = await pool
        .request()
        .query('SELECT name FROM sys.tables');
      const existingNames = new Set(existingTablesRes.recordset.map((r) => r.name));
      const missingTables = spec.tables.filter((t) => !existingNames.has(t));

      if (reset || missingTables.length > 0) {
        console.log(
          reset
            ? `  [${dbName}] Đang tạo lại schema (${spec.tables.length} bảng)...`
            : `  [${dbName}] Thiếu ${missingTables.length} bảng (${missingTables.join(', ')}), đang bù schema...`
        );
      }
      // Luôn chạy schemaSql idempotent (IF OBJECT_ID / IF NOT EXISTS) để bù cả bảng lẫn index mới.
      await pool.request().batch(spec.schemaSql);

      if (spec.seedSql.trim()) {
        await pool.request().batch(spec.seedSql);
      }

      const tablesRes = await pool
        .request()
        .query('SELECT name FROM sys.tables ORDER BY name');
      const fkRes = await pool.request().query(`
        SELECT fk.name AS fk_name,
               OBJECT_NAME(fk.parent_object_id) AS from_table,
               OBJECT_NAME(fk.referenced_object_id) AS to_table
        FROM sys.foreign_keys fk
      `);
      console.log(
        `  [${dbName}] Sẵn sàng — ${tablesRes.recordset.length} bảng, ${fkRes.recordset.length} FK nội bộ (0 FK xuyên service).`
      );
    } finally {
      await pool.close().catch(() => {});
    }
  }
} finally {
  await masterPool.close().catch(() => {});
}

console.log('\n  Hoàn tất khởi tạo 6 database microservice (UTC / SYSUTCDATETIME).\n');

