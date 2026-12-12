import sql from 'mssql';
import { config } from '../config/index.js';

const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const SAFE_DB_NAME = /^[A-Za-z0-9_]+$/;

const normalizeValue = (value) =>
  typeof value === 'string' && ISO_DATETIME.test(value) ? new Date(value) : value;

const bindPlaceholders = (text) => {
  let index = 0;
  return text.replace(/\?/g, () => `@p${index++}`);
};

const basePoolConfig = (database) => ({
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
  pool: { max: 10, min: 0, idleTimeoutMillis: 30_000 },
  connectionTimeout: 5_000,
  requestTimeout: 15_000,
});

let poolPromise = null;
let databaseEnsured = false;

/**
 * Đảm bảo Database riêng của service (IdentityDB) tồn tại khi khởi động lần đầu.
 */
export const ensureDatabaseExists = async () => {
  if (databaseEnsured) return;
  const dbName = config.sql.database;
  if (!SAFE_DB_NAME.test(dbName)) {
    throw new Error(`Tên database không hợp lệ: ${dbName}`);
  }

  const masterPool = new sql.ConnectionPool(basePoolConfig('master'));
  try {
    await masterPool.connect();
    await masterPool
      .request()
      .input('dbName', sql.NVarChar(128), dbName)
      .query(`IF DB_ID(@dbName) IS NULL EXEC(N'CREATE DATABASE [${dbName}]');`);
    databaseEnsured = true;
  } finally {
    await masterPool.close().catch(() => {});
  }
};

export const getPool = async () => {
  if (!poolPromise) {
    poolPromise = (async () => {
      await ensureDatabaseExists();
      return new sql.ConnectionPool(basePoolConfig(config.sql.database)).connect();
    })().catch((error) => {
      poolPromise = null;
      throw error;
    });
  }
  return poolPromise;
};

const createClient = (requestFactory) => ({
  async query(text, values = []) {
    const request = await requestFactory();
    values.forEach((value, index) => request.input(`p${index}`, normalizeValue(value)));
    return request.query(bindPlaceholders(text));
  },
  async all(text, ...values) {
    const result = await this.query(text, values);
    return result.recordset ?? [];
  },
  async get(text, ...values) {
    const rows = await this.all(text, ...values);
    return rows[0] ?? null;
  },
  async run(text, ...values) {
    const result = await this.query(text, values);
    return { changes: result.rowsAffected?.[0] ?? 0 };
  },
});

let database = null;

export const getDatabase = () => {
  if (!database) {
    database = createClient(async () => (await getPool()).request());
  }
  return database;
};

export const withTransaction = async (work) => {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin();
  try {
    const result = await work(createClient(async () => new sql.Request(transaction)));
    await transaction.commit();
    return result;
  } catch (error) {
    try {
      await transaction.rollback();
    } catch {
      // Ignore rollback errors if SQL Server already rolled back
    }
    throw error;
  }
};

export const checkDatabaseHealth = async () => {
  try {
    const pool = await getPool();
    await pool.request().query('SELECT 1 AS ok');
    return 'UP';
  } catch {
    return 'DOWN';
  }
};

export const closeDatabase = async () => {
  database = null;
  databaseEnsured = false;
  if (poolPromise) {
    const pool = await poolPromise.catch(() => null);
    poolPromise = null;
    if (pool) await pool.close();
  }
};

