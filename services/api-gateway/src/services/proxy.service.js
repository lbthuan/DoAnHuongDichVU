import { createProxyMiddleware } from 'http-proxy-middleware';
import { config, getServicesConfig } from '../config/index.js';
import { AppError } from '../utils/errors.js';
import { sendError } from '../utils/response.js';

const matchesPrefix = (pathname, prefixes) =>
  prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

const buildRouteTable = (services) => [
  {
    name: 'identity-service',
    target: services.identity,
    prefixes: ['/api/v1/auth', '/auth/me', '/api/v1/users', '/api/v1/stores'],
  },
  {
    name: 'catalog-service',
    target: services.catalog,
    prefixes: ['/api/v1/categories', '/api/v1/products'],
  },
  {
    name: 'inventory-service',
    target: services.inventory,
    prefixes: ['/api/v1/inventories'],
  },
  {
    name: 'order-service',
    target: services.order,
    prefixes: ['/api/v1/orders'],
  },
  {
    name: 'loyalty-service',
    target: services.loyalty,
    prefixes: ['/api/v1/loyalty'],
  },
  {
    name: 'integration-service',
    target: services.integration,
    prefixes: ['/soap/invoice', '/api/v1/integrations'],
  },
  {
    name: 'report-service',
    target: services.report,
    prefixes: ['/api/v1/reports'],
  },
];

const buildProxy = ({ name, target, prefixes }, proxyTimeoutMs) =>
  createProxyMiddleware({
    target,
    changeOrigin: true,
    proxyTimeout: proxyTimeoutMs,
    pathFilter: (pathname) => matchesPrefix(pathname, prefixes),
    on: {
      proxyReq: (proxyReq, req) => {
        req._proxyStartedAt = Date.now();

        // Bảo vệ tuyệt đối: xóa mọi header nội bộ trước khi gắn lại từ JWT đã xác thực.
        proxyReq.removeHeader('x-user-id');
        proxyReq.removeHeader('x-user-role');
        proxyReq.removeHeader('x-store-id');

        if (req.traceId) {
          proxyReq.setHeader('x-trace-id', req.traceId);
        }
        if (req.clientPlatform) {
          proxyReq.setHeader('x-client-platform', req.clientPlatform);
        }

        if (req.user?.userId && req.user?.role) {
          proxyReq.setHeader('x-user-id', String(req.user.userId));
          proxyReq.setHeader('x-user-role', String(req.user.role));
          if (
            req.user.storeId !== null &&
            req.user.storeId !== undefined &&
            String(req.user.storeId).trim() !== ''
          ) {
            proxyReq.setHeader('x-store-id', String(req.user.storeId));
          }
        }
      },
      error: (err, req, res) => {
        const traceId = req.traceId || 'unknown';
        const elapsedMs = req._proxyStartedAt ? Date.now() - req._proxyStartedAt : 0;
        const isTimeout =
          err?.code === 'ETIMEDOUT' ||
          err?.code === 'ECONNABORTED' ||
          err?.code === 'ESOCKETTIMEDOUT' ||
          (err?.code === 'ECONNRESET' && elapsedMs >= proxyTimeoutMs - 50);

        console.error(
          `[api-gateway] [traceId=${traceId}] Proxy error -> ${name} (${target}) [${err?.code || 'ERR'}]: ${err.message}`
        );

        if (res.headersSent) return;

        sendError(
          res,
          new AppError(
            isTimeout ? 504 : 502,
            isTimeout ? 'GATEWAY_TIMEOUT' : 'BAD_GATEWAY',
            isTimeout
              ? `Dịch vụ ${name} phản hồi quá thời gian quy định.`
              : `Không thể kết nối tới dịch vụ ${name}.`
          )
        );
      },
    },
  });

/**
 * Tạo danh sách Reverse Proxy Middleware cho 7 microservices (FR-GW-01).
 */
export const createServiceProxies = ({
  services,
  proxyTimeoutMs = config.proxyTimeoutMs,
} = {}) => {
  const resolvedServices = getServicesConfig(services);
  return buildRouteTable(resolvedServices).map((route) => buildProxy(route, proxyTimeoutMs));
};
