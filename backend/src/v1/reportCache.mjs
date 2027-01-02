/**
 * Tầng Cache-Aside cho Report Service (Redis + fallback tự động sang In-Memory Map).
 *
 * - Lưu riêng theo từng nguồn dữ liệu với key `report:v1:<sourceKey>`.
 * - Mỗi bản ghi JSON gồm `{ value, expiresAt }`:
 *     • `expiresAt`: mốc hết hạn tươi (mặc định 2 phút, cấu hình qua REPORT_CACHE_TTL_MS).
 *     • TTL vật lý trên Redis dài hơn (mặc định 24h, REPORT_CACHE_STALE_TTL_SEC)
 *       để khi service nguồn chậm > 2000ms hoặc lỗi sau khi hết hạn tươi vẫn còn
 *       dữ liệu cũ trả `stale: true`.
 * - Nếu môi trường local chưa bật Redis hoặc Redis mất kết nối → tự fallback sang
 *   In-Memory LRU Map mà không làm lỗi báo cáo.
 */
import { createClient } from 'redis';
import { config } from '../config.mjs';
import { AppError } from '../utils/errors.mjs';

export const REPORT_CACHE_TTL_MS = config.reportCacheTtlMs;
export const REPORT_TIMEOUT_MS = 2000;
export const REDIS_OP_TIMEOUT_MS = 400;
const REDIS_PREFIX = 'report:v1:';
const MAX_CACHE_ENTRIES = 500;
const REDIS_CONNECT_COOLDOWN_MS = 15_000;
const REDIS_WARN_COOLDOWN_MS = 30_000;

const memoryCache = new Map();

/**
 * undefined = tự kết nối lazy tới config.redisUrl (nếu REDIS_DISABLED !== 'true').
 * null      = tắt Redis tường minh (chỉ dùng In-Memory Map, tiện cho unit test).
 * object    = client được tiêm trực tiếp (mock hoặc instance).
 */
let injectedRedisClient = undefined;
let managedRedisClient = null;
let connectingPromise = null;
let nextConnectAttemptAt = 0;
let lastWarnAt = 0;

const warnRedisOnce = (message) => {
  const now = Date.now();
  if (now - lastWarnAt > REDIS_WARN_COOLDOWN_MS) {
    lastWarnAt = now;
    console.warn(`[report-cache] ${message}`);
  }
};

export const setReportRedisClient = (client) => {
  injectedRedisClient = client;
  nextConnectAttemptAt = 0;
};

export const getReportCacheSize = () => memoryCache.size;

const storeMemory = (key, entry) => {
  if (memoryCache.has(key)) memoryCache.delete(key);
  memoryCache.set(key, entry);
  while (memoryCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    memoryCache.delete(oldestKey);
  }
};

const getActiveRedisClient = async () => {
  if (injectedRedisClient !== undefined) {
    return injectedRedisClient;
  }
  if (process.env.REDIS_DISABLED === 'true') {
    return null;
  }
  if (managedRedisClient?.isOpen) {
    return managedRedisClient;
  }
  if (connectingPromise) {
    return connectingPromise;
  }
  if (Date.now() < nextConnectAttemptAt) {
    return null;
  }

  connectingPromise = (async () => {
    const client = createClient({
      url: config.redisUrl,
      socket: {
        connectTimeout: 800,
        reconnectStrategy: false,
      },
    });
    client.on('error', (err) => {
      warnRedisOnce(`Redis không khả dụng (${err.message}) — fallback sang In-Memory cache.`);
    });

    try {
      await client.connect();
      client.unref?.();
      managedRedisClient = client;
      console.log(`  [report-cache] Đã kết nối Redis (${config.redisUrl})`);
      return client;
    } catch (err) {
      nextConnectAttemptAt = Date.now() + REDIS_CONNECT_COOLDOWN_MS;
      warnRedisOnce(
        `Chưa kết nối được Redis tại ${config.redisUrl} (${err.message}) — dùng In-Memory cache.`
      );
      try {
        await client.disconnect();
      } catch {
        // Bỏ qua lỗi khi đóng socket chưa mở.
      }
      return null;
    } finally {
      connectingPromise = null;
    }
  })();

  return connectingPromise;
};

const withRedisOpTimeout = (promise, timeoutMs = REDIS_OP_TIMEOUT_MS) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Redis quá thời gian phản hồi (${timeoutMs}ms).`)),
      timeoutMs
    );
    if (typeof timer.unref === 'function') timer.unref();
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });

const readEntry = async (key, redisOpTimeoutMs = REDIS_OP_TIMEOUT_MS) => {
  try {
    const redisClient = await withRedisOpTimeout(getActiveRedisClient(), redisOpTimeoutMs);
    if (redisClient) {
      const raw = await withRedisOpTimeout(
        redisClient.get(`${REDIS_PREFIX}${key}`),
        redisOpTimeoutMs
      );
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && 'value' in parsed && 'expiresAt' in parsed) {
          storeMemory(key, parsed);
          return parsed;
        }
      }
    }
  } catch (err) {
    warnRedisOnce(`Lỗi đọc Redis (${key}): ${err.message} — fallback In-Memory.`);
  }
  return memoryCache.get(key) ?? null;
};

const writeEntry = async (key, entry, staleTtlSec, redisOpTimeoutMs = REDIS_OP_TIMEOUT_MS) => {
  storeMemory(key, entry);
  try {
    const redisClient = await withRedisOpTimeout(getActiveRedisClient(), redisOpTimeoutMs);
    if (!redisClient) return;
    await withRedisOpTimeout(
      redisClient.set(`${REDIS_PREFIX}${key}`, JSON.stringify(entry), {
        EX: staleTtlSec,
      }),
      redisOpTimeoutMs
    );
  } catch (err) {
    warnRedisOnce(`Lỗi ghi Redis (${key}): ${err.message} — tiếp tục dùng In-Memory.`);
  }
};

export const clearReportCache = () => {
  const keys = [...memoryCache.keys()];
  memoryCache.clear();

  const activeClient =
    injectedRedisClient !== undefined ? injectedRedisClient : managedRedisClient;
  if (!activeClient || typeof activeClient.del !== 'function') {
    return Promise.resolve();
  }

  return (async () => {
    try {
      if (typeof activeClient.keys === 'function') {
        const redisKeys = await activeClient.keys(`${REDIS_PREFIX}*`);
        if (redisKeys.length > 0) {
          await activeClient.del(redisKeys);
        }
        return;
      }
      if (keys.length > 0) {
        await activeClient.del(keys.map((k) => `${REDIS_PREFIX}${k}`));
      }
    } catch (err) {
      warnRedisOnce(`Lỗi xoá Redis cache: ${err.message}`);
    }
  })();
};

export const closeReportCache = async () => {
  const client = managedRedisClient;
  managedRedisClient = null;
  connectingPromise = null;
  if (!client) return;
  try {
    if (client.isOpen) {
      await client.quit();
    } else {
      await client.disconnect();
    }
  } catch {
    // Bỏ qua lỗi khi tắt tiến trình.
  }
};

const timeoutError = () =>
  new AppError(503, 'REPORT_TIMEOUT', 'Máy chủ tính báo cáo quá lâu. Vui lòng thử lại sau.');

const withTimeout = (promise, timeoutMs) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(timeoutError()), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });

/**
 * Xoá riêng bộ nhớ đệm In-Memory (phục vụ test mô phỏng đọc lại dữ liệu cũ từ Redis).
 */
export const clearMemoryOnlyCache = () => memoryCache.clear();

/**
 * Cache-aside cho từng nguồn dữ liệu báo cáo:
 * - Nếu cache còn hạn (`expiresAt > now()`): trả `{ value, stale: false }`.
 * - Hết hạn hoặc chưa có: gọi `compute()` kèm timeout `2000ms`.
 * - Thành công: lưu `{ value, expiresAt }` vào cả In-Memory và Redis (TTL vật lý dài để giữ bản stale).
 * - Thất bại mà có cache cũ (RAM hoặc Redis): trả `{ value: entry.value, stale: true }`.
 * - Thất bại mà chưa từng có cache: ném 503 (`REPORT_TIMEOUT` / `REPORT_SOURCE_ERROR`), giữ nguyên 400/403.
 */
export const withReportCache = async (
  key,
  compute,
  {
    ttlMs = config.reportCacheTtlMs,
    timeoutMs = REPORT_TIMEOUT_MS,
    staleTtlSec = config.reportCacheStaleTtlSec,
    redisOpTimeoutMs = REDIS_OP_TIMEOUT_MS,
    now = () => Date.now(),
  } = {}
) => {
  const nowMs = now();
  const entry = await readEntry(key, redisOpTimeoutMs);
  if (entry && entry.expiresAt > nowMs) {
    return { value: entry.value, stale: false };
  }

  try {
    const value = await withTimeout(compute(), timeoutMs);
    await writeEntry(key, { value, expiresAt: now() + ttlMs }, staleTtlSec, redisOpTimeoutMs);
    return { value, stale: false };
  } catch (error) {
    if (entry) {
      return { value: entry.value, stale: true };
    }
    if (error instanceof AppError) {
      if (error.code === 'REPORT_TIMEOUT' || error.code === 'UPSTREAM_TIMEOUT') {
        throw timeoutError();
      }
      if (error.status === 400 || error.status === 403) {
        throw error;
      }
    }
    if (error?.code === 'REPORT_TIMEOUT' || error?.code === 'UPSTREAM_TIMEOUT') {
      throw timeoutError();
    }
    console.error(`[report-cache] Lỗi nguồn báo cáo (${key}):`, error?.message ?? error);
    throw new AppError(
      503,
      'REPORT_SOURCE_ERROR',
      'Không thể tính báo cáo lúc này. Vui lòng thử lại sau.'
    );
  }
};

