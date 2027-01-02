/**
 * API Gateway — điểm vào duy nhất của hệ thống SOA (đặc tả mục 2.1).
 *
 * - Mở duy nhất cổng 5000 theo đặc tả (`GATEWAY_PORT`); app Expo và web-app trỏ vào cổng này.
 * - Mọi API dùng đường dẫn chuẩn `/api/v1/...` (và SOAP `/soap/invoice`), phản hồi
 *   trong một envelope v1 duy nhất. Đã gỡ hoàn toàn lớp routing cũ.
 * - `/api/v1/...` hoặc `/soap/...` chưa mở trả 501; đường dẫn còn lại trả 404.
 * - Định tuyến theo tiền tố tới 7 service nội bộ (chỉ bind 127.0.0.1).
 * - Gắn header nội bộ X-User-Id, X-Store-Id, X-Trace-Id, X-Client-Platform
 *   (service vẫn tự xác thực token, nên header chỉ phục vụ log/đối soát).
 */
import crypto from 'node:crypto';
import http from 'node:http';
import { config } from '../src/config.mjs';
import { corsHeaders, sendJson, sendSuccess } from '../src/http/respond.mjs';
import { verifyToken } from '../src/middleware/auth.mjs';
import { ENDPOINTS } from '../src/routes/index.mjs';
import { resolveTarget } from './routing.mjs';

const startedAt = Date.now();

/** Đường dẫn app Expo đang dùng (giữ nguyên, không đổi để không phá app). */
const LEGACY_ROUTES = [
  { prefix: '/api/auth', service: 'identity' },
  { prefix: '/api/branches', service: 'identity' },
  { prefix: '/api/staff', service: 'identity' },
  { prefix: '/api/notifications', service: 'identity' },
  { prefix: '/api/inventory', service: 'inventory' },
  { prefix: '/api/purchase-receipts', service: 'inventory' },
  { prefix: '/api/purchase-drafts', service: 'inventory' },
  { prefix: '/api/stock-transfers', service: 'inventory' },
  { prefix: '/api/products', service: 'catalog' },
  { prefix: '/api/orders', service: 'order' },
  { prefix: '/api/dashboard', service: 'report' },
];

/** Đường dẫn chuẩn SOA /api/v1 đã mở cho luồng Bán hàng POS & Khuyến mãi (Bạn A). */
const V1_ROUTES = [
  { prefix: '/api/v1/auth', service: 'identity' },
  { prefix: '/api/v1/products', service: 'catalog' },
  { prefix: '/api/v1/categories', service: 'catalog' },
  { prefix: '/api/v1/inventories', service: 'inventory' },
  { prefix: '/api/v1/orders', service: 'order' },
  { prefix: '/api/v1/loyalty', service: 'loyalty' },
  { prefix: '/api/v1/stores', service: 'identity' },
  { prefix: '/api/v1/staff', service: 'identity' },
  { prefix: '/api/v1/users', service: 'identity' },
  { prefix: '/api/v1/notifications', service: 'identity' },
  { prefix: '/api/v1/reports', service: 'report' },
];

/** Đường SOAP hoá đơn điện tử & API đối soát log (Bạn B, 2026-12-18). */
const SOAP_ROUTES = [
  { prefix: '/soap/invoice', service: 'integration' },
  { prefix: '/api/v1/integrations', service: 'integration' },
];

const matchesPrefix = (pathname, prefix) =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

const resolveTarget = (pathname) => {
  for (const route of LEGACY_ROUTES) {
    if (matchesPrefix(pathname, route.prefix)) {
      return { service: route.service, path: pathname };
    }
  }
  for (const route of V1_ROUTES) {
    if (matchesPrefix(pathname, route.prefix)) {
      return { service: route.service, path: pathname };
    }
  }
  for (const route of SOAP_ROUTES) {
    if (matchesPrefix(pathname, route.prefix)) {
      return { service: route.service, path: pathname };
    }
  }
  if (matchesPrefix(pathname, '/api/v1') || matchesPrefix(pathname, '/soap')) {
    return { notImplemented: true };
  }
  return null;
};

const serviceHost = (service) =>
  config.serviceHosts?.[service] ??
  (process.env[`${service.toUpperCase()}_HOST`]?.trim() || '127.0.0.1');

/** Rate limit in-memory (sliding window) cho API công khai, theo IP + X-Client-Platform. */
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 60;
const rateBuckets = new Map();

const clientIp = (req) =>
  (req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() ||
  req.socket?.remoteAddress ||
  'unknown';

const isPublicRateLimitedPath = (pathname, method) =>
  method === 'POST' &&
  (pathname === '/api/v1/auth/login' ||
    pathname === '/api/v1/auth/refresh' ||
    pathname === '/api/auth/login');

const checkRateLimit = (req, pathname, method) => {
  if (!isPublicRateLimitedPath(pathname, method)) return null;
  const platform =
    (req.headers['x-client-platform'] ?? 'unknown').toString().trim().toLowerCase() || 'unknown';
  const key = `${clientIp(req)}|${platform}`;
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW_MS;
  const bucket = (rateBuckets.get(key) ?? []).filter((ts) => ts > windowStart);
  if (bucket.length >= RATE_LIMIT_MAX) {
    rateBuckets.set(key, bucket);
    return RATE_LIMIT_WINDOW_MS - (now - bucket[0]);
  }
  bucket.push(now);
  rateBuckets.set(key, bucket);
  // Dọn key cũ thỉnh thoảng để map không phình.
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) {
      if (!v.length || v[v.length - 1] <= windowStart) rateBuckets.delete(k);
    }
  }
  return null;
};

const probe = (service) => {
  const host = serviceHost(service);
  const port = config.servicePorts[service];
  return new Promise((resolve) => {
    const request = http.get({ host, port, path: '/health', timeout: 1500 }, (response) => {
      response.resume();
      resolve(response.statusCode === 200 ? 'up' : `http-${response.statusCode}`);
    });
    request.on('timeout', () => {
      request.destroy();
      resolve('timeout');
    });
    request.on('error', () => resolve('down'));
  });
};

const proxy = (req, res, target, search) => {
  const port = config.servicePorts[target.service];
  const host = serviceHost(target.service);
  const headers = { ...req.headers };
  headers.host = `${host}:${port}`;
  headers['x-forwarded-by'] = 'api-gateway';
  headers['x-forwarded-for'] = req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? '';
  headers['x-trace-id'] =
    req.headers['x-trace-id'] ?? `trc_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  headers['x-client-platform'] = req.headers['x-client-platform'] ?? 'unknown';

  // Chặn client bên ngoài giả mạo header nội bộ X-User-Id / X-User-Role / X-Store-Id (FR-GW-02, BR-OD-04)
  delete headers['x-user-id'];
  delete headers['x-user-role'];
  delete headers['x-store-id'];
  delete headers['x-internal-key'];

  const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim();
  const payload = token ? verifyToken(token) : null;
  if (payload?.sub) headers['x-user-id'] = payload.sub;
  if (payload?.role) headers['x-user-role'] = payload.role;
  if (payload?.storeId) headers['x-store-id'] = payload.storeId;

  const parsedUrl = new URL(req.url ?? '/', 'http://localhost');
  // Một số route v1 (reports, users, staff, audits, transfers/imports) vẫn nhận
  // query `branchId` như bí danh của `storeId`, nên giữ fallback để tương thích.
  const requestedStore =
    parsedUrl.searchParams.get('storeId') || parsedUrl.searchParams.get('branchId');
  if (
    requestedStore &&
    requestedStore !== 'ALL' &&
    (!headers['x-store-id'] || payload?.role === 'ADMIN')
  ) {
    headers['x-store-id'] = requestedStore;
  }

  const upstream = http.request(
    { host, port, method: req.method, path: `${target.path}${search}`, headers },
    (response) => {
      res.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(res);
    }
  );

  upstream.on('error', (error) => {
    console.error(`[gateway] ${target.service} lỗi: ${error.message}`);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    sendJson(
      res,
      502,
      {
        data: null,
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: `Service ${target.service} chưa chạy hoặc không phản hồi.`,
        },
      },
      req.headers.origin ?? ''
    );
  });

  req.pipe(upstream);
};

const handle = async (req, res) => {
  const origin = req.headers.origin ?? '';
  const method = req.method ?? 'GET';

  if (method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(origin));
    res.end();
    return;
  }

  let url;
  try {
    url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  } catch {
    sendJson(
      res,
      400,
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Đường dẫn không hợp lệ.' } },
      origin
    );
    return;
  }
  const { pathname } = url;

  // Health của gateway: trạng thái gateway + 7 service nội bộ.
  if ((pathname === '/health' || pathname === '/api/health') && method === 'GET') {
    const entries = Object.keys(config.servicePorts);
    const statuses = await Promise.all(
      entries.map(async (service) => [
        service,
        { port: config.servicePorts[service], status: await probe(service) },
      ])
    );
    const services = Object.fromEntries(statuses);
    const allUp = statuses.every(([, info]) => info.status === 'up');
    sendJson(
      res,
      200,
      {
        data: {
          status: allUp ? 'ok' : 'degraded',
          service: 'api-gateway',
          uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
          services,
        },
        error: null,
      },
      origin
    );
    return;
  }

  if ((pathname === '/' || pathname === '/api') && method === 'GET') {
    sendSuccess(
      res,
      {
        data: {
          name: 'Store Manager Backend',
          service: 'api-gateway',
          architecture: 'SOA — API Gateway + 7 service nội bộ',
          version: '1.0.0',
          database: config.databaseLabel,
          services: Object.entries(config.servicePorts).map(([service, port]) => ({
            service,
            host: serviceHost(service),
            port,
          })),
          endpoints: ENDPOINTS,
        },
      },
      origin
    );
    return;
  }

  const target = resolveTarget(pathname);
  if (!target) {
    sendJson(
      res,
      404,
      { success: false, error: { code: 'NOT_FOUND', message: 'Không tìm thấy endpoint.' } },
      origin
    );
    return;
  }
  if (target.notImplemented) {
    sendJson(
      res,
      501,
      {
        data: null,
        error: {
          code: 'NOT_IMPLEMENTED',
          message: `Endpoint "${pathname}" thuộc đặc tả SOA nhưng chưa được backend mở. Xem GET /api để biết các endpoint /api/v1 đang mở.`,
        },
      },
      origin
    );
    return;
  }

  const retryAfterMs = checkRateLimit(req, pathname, method);
  if (retryAfterMs !== null) {
    const retryAfterSec = Math.max(1, Math.ceil(retryAfterMs / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    sendJson(
      res,
      429,
      {
        success: false,
        error: {
          code: 'RATE_LIMITED',
          message: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.',
        },
      },
      origin
    );
    return;
  }

  proxy(req, res, target, url.search);
};

const shownHost = config.host === '0.0.0.0' ? 'localhost' : config.host;
const server = http.createServer(handle);

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`\n  [gateway] Cổng ${config.gatewayPort} đang bị tiến trình khác giữ.`);
    console.error('  Tắt tiến trình đó hoặc đổi GATEWAY_PORT trong backend/.env rồi chạy lại.\n');
  } else {
    console.error('[gateway] Lỗi server:', error);
  }
  process.exit(1);
});

console.log('');
console.log('  Store Manager Backend — API Gateway (SOA)');
console.log(`  → CSDL: ${config.databaseLabel}`);
console.log('  → Service nội bộ:');
for (const [service, port] of Object.entries(config.servicePorts)) {
  console.log(`     • ${service.padEnd(12)} http://${serviceHost(service)}:${port}`);
}
console.log('');
console.log('  App Expo trỏ vào gateway (.env.local):');
console.log(`  EXPO_PUBLIC_API_URL=http://${shownHost}:${config.gatewayPort}`);
console.log('');

server.listen(config.gatewayPort, config.host, () => {
  console.log(`  [gateway] http://${shownHost}:${config.gatewayPort}`);
  console.log(`  [gateway] bind theo HOST=${config.host} · cổng ${config.gatewayPort}`);
});

const shutdown = (signal) => {
  console.log(`\n  [gateway] Nhận ${signal}, đang dừng...`);
  const forceExit = setTimeout(() => process.exit(1), 5000);
  forceExit.unref();
  server.close(() => process.exit(0));
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
