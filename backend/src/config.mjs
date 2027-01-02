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

const rawTtlHours = Number(env('TOKEN_TTL_HOURS', '12'));
const rawSqlPort = Number(env('SQL_PORT', '1433'));
const rawExpiryAlertDays = Number(env('EXPIRY_ALERT_DAYS', '30'));
const rawNotificationRetentionDays = Number(env('NOTIFICATION_RETENTION_DAYS', '30'));
const rawPermissionRetentionDays = Number(env('NOTIFICATION_RETENTION_DAYS_PERMISSION', '90'));
const rawDisposalRetentionDays = Number(env('NOTIFICATION_RETENTION_DAYS_DISPOSAL', '180'));

const positiveDays = (value, fallback) =>
  Number.isInteger(value) && value > 0 ? value : fallback;

const positivePort = (value, fallback) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 && parsed < 65536 ? parsed : fallback;
};

const positiveInt = (value, fallback) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

const nonNegativeInt = (value, fallback) => {
  if (value === '' || value === undefined || value === null) return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
};

export const config = {
  env: env('NODE_ENV', 'development'),
  host: env('HOST', '127.0.0.1'),
  serviceHost: env('SERVICE_HOST', '127.0.0.1'),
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
  email: {
    host: env('SMTP_HOST', ''),
    port: positivePort(env('SMTP_PORT', '587'), 587),
    secure: env('SMTP_SECURE', '').toLowerCase() === 'true',
    user: env('SMTP_USER', ''),
    password: env('SMTP_PASSWORD', ''),
    from: env('SMTP_FROM', ''),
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
  /**
   * Hạn lưu thông báo **đã đọc** theo loại (ngày). Thông báo chưa đọc không bị
   * xoá tự động; loại không có trong map cũng không bị xoá.
   */
  notificationRetentionDays: {
    STOCK_TRANSFER: positiveDays(rawNotificationRetentionDays, 30),
    EXPIRY: positiveDays(rawNotificationRetentionDays, 30),
    STAFF_PERMISSION: positiveDays(rawPermissionRetentionDays, 90),
    PRICE_UPDATE: positiveDays(rawNotificationRetentionDays, 30),
    STOCK_IMPORT: positiveDays(rawNotificationRetentionDays, 30),
    EXPIRED_DISPOSAL: positiveDays(rawDisposalRetentionDays, 180),
  },
  /** Kiến trúc SOA: API Gateway mở cổng 5000 theo đặc tả — app Expo gọi vào cổng này. */
  gatewayPort: positivePort(env('GATEWAY_PORT', ''), 5000),
  /** RabbitMQ cho giao tiếp bất đồng bộ (order.completed -> Loyalty / Integration). */
  rabbitmqUrl: env('RABBITMQ_URL', 'amqp://127.0.0.1:5672'),
  /** Redis cache cho Report Service (tự fallback in-memory nếu chưa bật container). */
  redisUrl: env('REDIS_URL', 'redis://127.0.0.1:6379'),
  /** Thời gian cache tươi cho báo cáo (ms, mặc định 2 phút; cấu hình 2–5 phút). */
  reportCacheTtlMs: positiveInt(env('REPORT_CACHE_TTL_MS', ''), 2 * 60 * 1000),
  /** TTL vật lý giữ bản ghi cũ trên Redis (giây, mặc định 24h) để phục vụ fallback stale: true. */
  reportCacheStaleTtlSec: positiveInt(env('REPORT_CACHE_STALE_TTL_SEC', ''), 24 * 60 * 60),
  /** Khoá xác thực gọi nội bộ giữa các microservice (127.0.0.1 / Docker network). */
  internalServiceKey: env('INTERNAL_SERVICE_KEY', 'soa-internal-dev-key-2026'),
  /** Timeout mặc định khi gọi HTTP liên service (5000ms theo đặc tả). */
  internalTimeoutMs: positivePort(env('INTERNAL_TIMEOUT_MS', ''), 5000),
  /** Hoá đơn điện tử: hiện chỉ có chế độ giả lập theo mẫu XML của đặc tả. */
  invoiceProvider: env('INVOICE_PROVIDER', 'mock'),
  invoiceMockTaxCode: env('INVOICE_MOCK_TAX_CODE', '0312345678'),
  /** URL SOAP hoá đơn điện tử (để trống = tự gọi loopback /soap/invoice của Integration Service). */
  invoiceSoapUrl: env('INVOICE_SOAP_URL', ''),
  /** Số lần retry tối đa (mặc định 3 → delay 1s, 2s, 4s). */
  invoiceMaxRetries: nonNegativeInt(env('INVOICE_MAX_RETRIES', ''), 3),
  /** Độ trễ cơ bản cho Exponential Backoff (ms). */
  invoiceRetryBaseDelayMs: positiveDays(Number(env('INVOICE_RETRY_BASE_MS', '')), 1000),
  /** Timeout mỗi lần gọi SOAP (ms). */
  invoiceSoapTimeoutMs: positivePort(env('INVOICE_SOAP_TIMEOUT_MS', ''), 5000),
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
  /** Tên 6 database tách riêng cho từng microservice (NFR-06). Report Service không sở hữu DB. */
  serviceDatabases: {
    identity: env('IDENTITY_DB_NAME', 'StoreIdentityDB'),
    catalog: env('CATALOG_DB_NAME', 'StoreCatalogDB'),
    inventory: env('INVENTORY_DB_NAME', 'StoreInventoryDB'),
    order: env('ORDER_DB_NAME', 'StoreOrderDB'),
    loyalty: env('LOYALTY_DB_NAME', 'StoreLoyaltyDB'),
    integration: env('INTEGRATION_DB_NAME', 'StoreIntegrationDB'),
  },
  /** Host downstream cho gateway (Docker Network). Fallback 127.0.0.1 khi chạy local. */
  serviceHosts: {
    identity: env('IDENTITY_HOST', '127.0.0.1'),
    catalog: env('CATALOG_HOST', '127.0.0.1'),
    inventory: env('INVENTORY_HOST', '127.0.0.1'),
    order: env('ORDER_HOST', '127.0.0.1'),
    loyalty: env('LOYALTY_HOST', '127.0.0.1'),
    integration: env('INTEGRATION_HOST', '127.0.0.1'),
    report: env('REPORT_HOST', '127.0.0.1'),
  },
};

export const validateProductionConfig = (cfg) => {
  if (cfg.env !== 'production') return;
  if (cfg.tokenSecret.length < 32 || cfg.tokenSecret === 'backend-dev-secret-doi-khi-chay-that') {
    throw new Error('Production requires a unique TOKEN_SECRET of at least 32 characters.');
  }
  if (
    !cfg.internalServiceKey ||
    cfg.internalServiceKey.length < 24 ||
    cfg.internalServiceKey === 'soa-internal-dev-key-2026'
  ) {
    throw new Error('Production requires a unique INTERNAL_SERVICE_KEY of at least 24 characters.');
  }
  if (!cfg.corsOrigin) throw new Error('Production requires an explicit CORS_ORIGIN.');
  if (cfg.invoiceProvider !== 'mock') {
    throw new Error('Only INVOICE_PROVIDER=mock is supported (no real e-invoice provider is configured).');
  }
};

if (config.env === 'production') {
  validateProductionConfig(config);
} else if (config.tokenSecret === 'backend-dev-secret-doi-khi-chay-that') {
  console.warn('[backend] TOKEN_SECRET đang dùng giá trị phát triển; hãy thay khi triển khai.');
}

/** Nhãn hiển thị của CSDL (dùng cho log và GET /api). */
config.databaseLabel = env(
  'DATABASE_LABEL',
  `SQL Server ${config.sql.server}:${config.sql.port}/${config.sql.database}`
);
