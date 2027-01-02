/**
 * FILE KẾT NỐI CSDL — mọi repository đều lấy kết nối từ đây.
 *
 * - CSDL: SQL Server, database `StoreApp` (cấu hình trong backend/.env).
 * - Dùng chung một pool `mssql` cho cả tiến trình.
 * - `db.all/get/run` nhận câu SQL với placeholder `?` và tham số truyền vào,
 *   tự đổi sang tham số `@p0, @p1…` để tránh SQL injection.
 * - Lần chạy đầu: `npm run db:init` tạo schema + seed (sqlserver/*.sql).
 */
import sql from 'mssql';
import { config } from '../config.mjs';

const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/** Chuỗi ISO → Date để SQL Server nhận đúng kiểu DATETIME2. */
const normalizeValue = (value) =>
  typeof value === 'string' && ISO_DATETIME.test(value) ? new Date(value) : value;

/** `?` → `@p0, @p1…` theo đúng thứ tự tham số. */
const bindPlaceholders = (text) => {
  let index = 0;
  return text.replace(/\?/g, () => `@p${index++}`);
};

const poolConfig = {
  server: config.sql.server,
  port: config.sql.port,
  database: config.sql.database,
  user: config.sql.user || undefined,
  password: config.sql.password || undefined,
  options: {
    // Chuẩn hóa thời gian UTC (NFR-12): mọi cột thời gian trong DB lưu theo SYSUTCDATETIME().
    useUTC: true,
    encrypt: config.sql.encrypt,
    trustServerCertificate: config.sql.trustServerCertificate,
    enableArithAbort: true,
  },
  pool: { max: 10, min: 0, idleTimeoutMillis: 30_000 },
  connectionTimeout: 15_000,
  requestTimeout: 30_000,
};

let poolPromise = null;

/** Kết nối pool (tạo một lần, dùng lại cho mọi request). */
export const getPool = () => {
  if (!poolPromise) {
    poolPromise = new sql.ConnectionPool(poolConfig).connect().catch((error) => {
      poolPromise = null;
      throw error;
    });
  }
  return poolPromise;
};

/**
 * Bọc một "phạm vi" (pool hoặc transaction) thành API query gọn:
 *   db.all(sql, ...params)  → mảng dòng
 *   db.get(sql, ...params)  → dòng đầu hoặc null
 *   db.run(sql, ...params)  → { changes }
 */
export const createClient = (requestFactory, databaseName = undefined) => {
  // Không dùng `this` trong các hàm dưới đây: repository hay truyền `db` đi tiếp
  // (vd: notify(db, ...)), nếu tách hàm ra khỏi object thì `this` sẽ mất và gây
  // lỗi "db.all is not a function".
  const query = async (text, values = []) => {
    const request = await requestFactory();
    values.forEach((value, index) => request.input(`p${index}`, normalizeValue(value)));
    return request.query(bindPlaceholders(text));
  };

  const all = async (text, ...values) => {
    const result = await query(text, values);
    return result.recordset ?? [];
  };

  const get = async (text, ...values) => {
    const rows = await all(text, ...values);
    return rows[0] ?? null;
  };

  const run = async (text, ...values) => {
    const result = await query(text, values);
    return { changes: result.rowsAffected?.[0] ?? 0 };
  };

  return databaseName ? { query, all, get, run, databaseName } : { query, all, get, run };
};

let database = null;

/** Client dùng chung cho toàn tiến trình (lazy — pool chỉ mở khi có query đầu). */
export const getDatabase = () => {
  if (!database) {
    database = createClient(async () => (await getPool()).request(), config.sql.database);
  }
  return database;
};

/**
 * Chạy một loạt thao tác ghi trong 1 transaction. Ném lỗi → ROLLBACK toàn bộ,
 * nhờ vậy tồn kho và trạng thái phiếu không bao giờ lệch nhau.
 */
export const withTransaction = async (work) => {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin();
  try {
    const result = await work(
      createClient(async () => new sql.Request(transaction), config.sql.database)
    );
    await transaction.commit();
    return result;
  } catch (error) {
    try {
      await transaction.rollback();
    } catch {
      // Bỏ qua: transaction có thể đã tự rollback.
    }
    throw error;
  }
};

export const closeDatabase = async () => {
  database = null;
  if (poolPromise) {
    const pool = await poolPromise.catch(() => null);
    poolPromise = null;
    if (pool) await pool.close();
  }
};
