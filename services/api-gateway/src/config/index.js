import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT_DIR = path.resolve(SRC_DIR, '..');

const ENV_FILE = path.join(ROOT_DIR, '.env');
if (fs.existsSync(ENV_FILE)) {
  process.loadEnvFile(ENV_FILE);
}

const env = (key, fallback = '') => {
  const value = process.env[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
};

const positiveInt = (value, fallback) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

export const getServicesConfig = (overrides = {}) => ({
  identity: overrides.identity ?? env('IDENTITY_SERVICE_URL', 'http://identity-service:5001'),
  catalog: overrides.catalog ?? env('CATALOG_SERVICE_URL', 'http://catalog-service:5002'),
  inventory: overrides.inventory ?? env('INVENTORY_SERVICE_URL', 'http://inventory-service:5003'),
  order: overrides.order ?? env('ORDER_SERVICE_URL', 'http://order-service:5004'),
  loyalty: overrides.loyalty ?? env('LOYALTY_SERVICE_URL', 'http://loyalty-service:5005'),
  integration:
    overrides.integration ?? env('INTEGRATION_SERVICE_URL', 'http://integration-service:5006'),
  report: overrides.report ?? env('REPORT_SERVICE_URL', 'http://report-service:5007'),
});

export const config = {
  serviceName: 'api-gateway',
  env: env('NODE_ENV', 'development'),
  host: env('HOST', '0.0.0.0'),
  port: positiveInt(env('PORT', '5000'), 5000),
  corsOrigin: env('CORS_ORIGIN', '*'),
  jwtSecret: env('JWT_SECRET', 'soa-chain-store-dev-jwt-secret-key-2026'),
  redisUrl: env('REDIS_URL', 'redis://localhost:6379'),
  proxyTimeoutMs: positiveInt(env('PROXY_TIMEOUT_MS', '5000'), 5000),
  enableAccessLog: env('ENABLE_ACCESS_LOG', 'true').toLowerCase() !== 'false',
  rateLimit: {
    windowMs: positiveInt(env('RATE_LIMIT_WINDOW_MS', '60000'), 60000),
    maxWeb: positiveInt(env('RATE_LIMIT_MAX_WEB', '120'), 120),
    maxMobile: positiveInt(env('RATE_LIMIT_MAX_MOBILE', '60'), 60),
  },
  services: getServicesConfig(),
};
