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

const parseDurationMs = (expr, fallbackMs) => {
  const match = String(expr || '').trim().match(/^(\d+)\s*(ms|s|m|h|d)$/i);
  if (!match) return fallbackMs;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multipliers = {
    ms: 1,
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return amount * multipliers[unit];
};

const refreshExpiresIn = env('JWT_REFRESH_EXPIRES_IN', '7d');

export const config = {
  serviceName: 'identity-service',
  env: env('NODE_ENV', 'development'),
  host: env('HOST', '0.0.0.0'),
  port: positiveInt(env('PORT', '5001'), 5001),
  autoInitDb: env('AUTO_INIT_DB', 'true').toLowerCase() !== 'false',
  initSqlFile: path.join(ROOT_DIR, 'sql', 'init.sql'),
  sql: {
    server: env('SQL_SERVER', 'localhost'),
    port: positiveInt(env('SQL_PORT', '1433'), 1433),
    database: env('SQL_DATABASE', 'IdentityDB'),
    user: env('SQL_USER', 'sa'),
    password: env('SQL_PASSWORD', ''),
    encrypt: env('SQL_ENCRYPT', 'false').toLowerCase() === 'true',
    trustServerCertificate: env('SQL_TRUST_CERT', 'true').toLowerCase() !== 'false',
  },
  redisUrl: env('REDIS_URL', 'redis://localhost:6379'),
  jwt: {
    secret: env('JWT_SECRET', 'soa-chain-store-dev-jwt-secret-key-2026'),
    accessExpiresIn: env('JWT_ACCESS_EXPIRES_IN', '15m'),
    refreshExpiresIn,
    refreshTtlMs: parseDurationMs(refreshExpiresIn, 7 * 24 * 60 * 60 * 1000),
  },
  bcryptRounds: positiveInt(env('BCRYPT_ROUNDS', '10'), 10),
  onDutyWindowMinutes: positiveInt(env('ON_DUTY_WINDOW_MINUTES', '30'), 30),
};
