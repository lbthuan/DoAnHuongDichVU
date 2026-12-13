/**
 * Cấu hình backend — đọc `backend/.env` (nếu có) rồi tới biến môi trường.
 * CSDL: SQL Server, database `StoreApp`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/** Thư mục gốc backend (chứa package.json, sqlserver/, src/) */
export const ROOT_DIR = path.resolve(SRC_DIR, '..');

const ENV_FILE = path.join(ROOT_DIR, '.env');
if (fs.existsSync(ENV_FILE)) {
  process.loadEnvFile(ENV_FILE);
}

const env = (key, fallback = '') => {
  const value = process.env[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
};

/**
 * Một số runner export sẵn `PORT=0` — chỉ nhận cổng nguyên dương, còn lại
 * dùng 4000 để không bind nhầm cổng ngẫu nhiên.
 */
const rawPort = Number(process.env.PORT);
const PORT = Number.isInteger(rawPort) && rawPort > 0 ? rawPort : 4000;

const rawTtlHours = Number(env('TOKEN_TTL_HOURS', '12'));
const rawSqlPort = Number(env('SQL_PORT', '1433'));
const rawExpiryAlertDays = Number(env('EXPIRY_ALERT_DAYS', '30'));
const rawCleanupRetentionDays = Number(env('CLEANUP_RETENTION_DAYS', '7'));
const rawCleanupGraceDays = Number(env('CLEANUP_GRACE_DAYS', '7'));
const rawCleanupWeeklyDays = Number(env('CLEANUP_WEEKLY_DAYS', '7'));

const positiveDays = (value, fallback) =>
  Number.isInteger(value) && value > 0 ? value : fallback;

const positivePort = (value, fallback) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 && parsed < 65536 ? parsed : fallback;
};

export const config = {
  env: env('NODE_ENV', 'development'),
  host: env('HOST', '127.0.0.1'),
  port: PORT,
  corsOrigin: env('CORS_ORIGIN', ''),
  sql: {
    server: env('SQL_SERVER', '127.0.0.1'),
    port: Number.isInteger(rawSqlPort) && rawSqlPort > 0 ? rawSqlPort : 1433,
    database: env('SQL_DATABASE', 'StoreApp'),
    user: env('SQL_USER', ''),
    password: env('SQL_PASSWORD', ''),
    /** Mặc định tắt mã hoá vì SQL Server local dùng chứng chỉ tự ký. */
    encrypt: env('SQL_ENCRYPT', 'false').toLowerCase() === 'true',
    trustServerCertificate: env('SQL_TRUST_CERT', 'true').toLowerCase() !== 'false',
  },
  schemaFile: path.join(ROOT_DIR, 'sqlserver', 'schema.sql'),
  seedFile: path.join(ROOT_DIR, 'sqlserver', 'seed.sql'),
  tokenSecret: env('TOKEN_SECRET', 'backend-dev-secret-doi-khi-chay-that'),
  tokenTtlMs:
    (Number.isFinite(rawTtlHours) && rawTtlHours > 0 ? rawTtlHours : 12) * 60 * 60 * 1000,
  /** Giới hạn body JSON: 1 MB */
  bodyLimitBytes: 1_000_000,
  /** Tài khoản nhân viên được coi là đang hoạt động nếu dùng app trong 30 phút gần nhất */
  activeWindowMs: 30 * 60 * 1000,
  expiryAlertDays:
    Number.isInteger(rawExpiryAlertDays) && rawExpiryAlertDays > 0
      ? rawExpiryAlertDays
      : 30,
  /** Chỉ dọn dẹp thông báo đã đọc cũ hơn số ngày này */
  cleanupRetentionDays: positiveDays(rawCleanupRetentionDays, 7),
  /** Số ngày người dùng còn có thể từ chối dọn dẹp */
  cleanupGraceDays: positiveDays(rawCleanupGraceDays, 7),
  /** Mỗi tuần (7 ngày) gửi một phiếu dọn dẹp mới */
  cleanupWeeklyDays: positiveDays(rawCleanupWeeklyDays, 7),
  /**
   * Kiến trúc SOA: API Gateway mở cổng 5000 theo đặc tả, vẫn mở thêm `port`
   * (mặc định 4000) để app Expo đang chạy không phải đổi cấu hình.
   */
  gatewayPort: positivePort(env('GATEWAY_PORT', ''), 5000),
  /** Cổng riêng của từng microservice — chỉ bind 127.0.0.1 (nội bộ). */
  servicePorts: {
    identity: positivePort(env('IDENTITY_PORT', ''), 5001),
    catalog: positivePort(env('CATALOG_PORT', ''), 5002),
    inventory: positivePort(env('INVENTORY_PORT', ''), 5003),
    order: positivePort(env('ORDER_PORT', ''), 5004),
    loyalty: positivePort(env('LOYALTY_PORT', ''), 5005),
    integration: positivePort(env('INTEGRATION_PORT', ''), 5006),
    report: positivePort(env('REPORT_PORT', ''), 5007),
  },
};

if (config.env === 'production') {
  if (config.tokenSecret.length < 32 || config.tokenSecret === 'backend-dev-secret-doi-khi-chay-that') {
    throw new Error('Production requires a unique TOKEN_SECRET of at least 32 characters.');
  }
  if (!config.corsOrigin) throw new Error('Production requires an explicit CORS_ORIGIN.');
} else if (config.tokenSecret === 'backend-dev-secret-doi-khi-chay-that') {
  console.warn('[backend] TOKEN_SECRET đang dùng giá trị phát triển; hãy thay khi triển khai.');
}

/** Nhãn hiển thị của CSDL (dùng cho log và GET /api). */
config.databaseLabel = `SQL Server ${config.sql.server}:${config.sql.port}/${config.sql.database}`;
