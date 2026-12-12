import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import jwt from 'jsonwebtoken';

import { createApp as createGatewayApp } from '../src/app.js';
import { config, getServicesConfig } from '../src/config/index.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const startHttpServer = (handler, servers) =>
  new Promise((resolve) => {
    const server = http.createServer(handler);
    servers.push(server);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });

const startExpressApp = (app, servers) =>
  new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
    servers.push(server);
  });

const closeAllServers = async (servers) => {
  await Promise.all(
    servers.map(
      (server) =>
        new Promise((resolve) => {
          server.closeAllConnections?.();
          server.close(() => resolve());
        })
    )
  );
};

test('getServicesConfig uses Docker service names by default', () => {
  const prev = {
    IDENTITY_SERVICE_URL: process.env.IDENTITY_SERVICE_URL,
    CATALOG_SERVICE_URL: process.env.CATALOG_SERVICE_URL,
    INVENTORY_SERVICE_URL: process.env.INVENTORY_SERVICE_URL,
    ORDER_SERVICE_URL: process.env.ORDER_SERVICE_URL,
    LOYALTY_SERVICE_URL: process.env.LOYALTY_SERVICE_URL,
    INTEGRATION_SERVICE_URL: process.env.INTEGRATION_SERVICE_URL,
    REPORT_SERVICE_URL: process.env.REPORT_SERVICE_URL,
  };
  try {
    for (const key of Object.keys(prev)) delete process.env[key];
    const defaults = getServicesConfig();
    assert.equal(defaults.identity, 'http://identity-service:5001');
    assert.equal(defaults.catalog, 'http://catalog-service:5002');
    assert.equal(defaults.inventory, 'http://inventory-service:5003');
    assert.equal(defaults.order, 'http://order-service:5004');
    assert.equal(defaults.loyalty, 'http://loyalty-service:5005');
    assert.equal(defaults.integration, 'http://integration-service:5006');
    assert.equal(defaults.report, 'http://report-service:5007');
  } finally {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('Gateway handles Trace ID, web-only CORS, platform rate limit, JWT headers, and public SOAP', async () => {
  const servers = [];
  const capturedHeaders = [];

  try {
    const mockIdentity = await startHttpServer((req, res) => {
      capturedHeaders.push({ path: req.url, headers: { ...req.headers } });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: { path: req.url }, error: null }));
    }, servers);

    const mockIntegration = await startHttpServer((req, res) => {
      capturedHeaders.push({ path: req.url, headers: { ...req.headers } });
      res.writeHead(200, { 'content-type': 'text/xml; charset=utf-8' });
      res.end('<wsdl:definitions/>');
    }, servers);

    const mockSlowCatalog = await startHttpServer((req, res) => {
      const timer = setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200);
          res.end('late');
        }
      }, 600);
      req.on('close', () => clearTimeout(timer));
    }, servers);

    // Port không có tiến trình lắng nghe để test 502 BAD_GATEWAY
    const deadOrderServer = await startHttpServer((_req, res) => res.end(), []);
    const deadOrderPort = deadOrderServer.address().port;
    await closeAllServers([deadOrderServer]);

    const blacklistedJtis = new Set(['revoked-jti']);

    const app = createGatewayApp({
      enableAccessLog: false,
      corsOrigin: 'http://web.local',
      proxyTimeoutMs: 200,
      rateLimit: { windowMs: 60_000, maxWeb: 50, maxMobile: 2 },
      isBlacklisted: async (key) => blacklistedJtis.has(key),
      services: {
        identity: `http://127.0.0.1:${mockIdentity.address().port}`,
        catalog: `http://127.0.0.1:${mockSlowCatalog.address().port}`,
        order: `http://127.0.0.1:${deadOrderPort}`,
        integration: `http://127.0.0.1:${mockIntegration.address().port}`,
      },
    });

    const gw = await startExpressApp(app, servers);
    const baseUrl = `http://127.0.0.1:${gw.address().port}`;

    // 1. Tự sinh X-Trace-Id dạng UUID & giữ nguyên nếu client truyền
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    assert.match(healthRes.headers.get('x-trace-id'), UUID_REGEX);

    const customTrace = 'trc-custom-12345';
    const customTraceRes = await fetch(`${baseUrl}/health`, {
      headers: { 'x-trace-id': customTrace },
    });
    assert.equal(customTraceRes.headers.get('x-trace-id'), customTrace);

    // 2. CORS chỉ áp dụng cho web
    const webCorsOk = await fetch(`${baseUrl}/health`, {
      headers: { origin: 'http://web.local', 'x-client-platform': 'web' },
    });
    assert.equal(webCorsOk.status, 200);
    assert.equal(webCorsOk.headers.get('access-control-allow-origin'), 'http://web.local');

    const webCorsDenied = await fetch(`${baseUrl}/health`, {
      headers: { origin: 'http://evil.local', 'x-client-platform': 'web' },
    });
    assert.equal(webCorsDenied.status, 403);
    const corsDeniedBody = await webCorsDenied.json();
    assert.equal(corsDeniedBody.data, null);
    assert.equal(corsDeniedBody.error.code, 'CORS_NOT_ALLOWED');

    const mobileNoCors = await fetch(`${baseUrl}/health`, {
      headers: { origin: 'http://evil.local', 'x-client-platform': 'mobile' },
    });
    assert.equal(mobileNoCors.status, 200);
    assert.equal(mobileNoCors.headers.get('access-control-allow-origin'), null);

    // 3. Public route /soap/invoice?wsdl đi qua không cần token & xóa header giả mạo
    const soapRes = await fetch(`${baseUrl}/soap/invoice?wsdl`, {
      headers: {
        'x-client-platform': 'web',
        'x-user-id': 'spoofed-id',
        'x-user-role': 'Admin',
        'x-store-id': 'spoofed-store',
      },
    });
    assert.equal(soapRes.status, 200);
    const soapCapture = capturedHeaders.at(-1);
    assert.equal(soapCapture.path, '/soap/invoice?wsdl');
    assert.equal(soapCapture.headers['x-user-id'], undefined);
    assert.equal(soapCapture.headers['x-user-role'], undefined);
    assert.equal(soapCapture.headers['x-store-id'], undefined);

    // 4. JWT hợp lệ -> xóa giả mạo & gắn đúng X-User-Id, X-User-Role, X-Store-Id
    const validJwt = jwt.sign(
      { userId: 'st1', role: 'Manager', storeId: 'b1', jti: 'valid-jti' },
      config.jwtSecret,
      { expiresIn: '15m' }
    );
    const authForwardRes = await fetch(`${baseUrl}/api/v1/stores/b1/staff`, {
      headers: {
        authorization: `Bearer ${validJwt}`,
        'x-user-id': 'hacker',
        'x-user-role': 'Admin',
        'x-store-id': 'b9',
      },
    });
    assert.equal(authForwardRes.status, 200);
    const authCapture = capturedHeaders.at(-1);
    assert.equal(authCapture.headers['x-user-id'], 'st1');
    assert.equal(authCapture.headers['x-user-role'], 'Manager');
    assert.equal(authCapture.headers['x-store-id'], 'b1');
    assert.match(authCapture.headers['x-trace-id'], UUID_REGEX);

    // 5. Lỗi 401 khi thiếu / sai / thu hồi / hết hạn token
    const noTokenRes = await fetch(`${baseUrl}/api/v1/orders`);
    assert.equal(noTokenRes.status, 401);
    assert.equal((await noTokenRes.json()).error.code, 'UNAUTHORIZED');

    const revokedJwt = jwt.sign(
      { userId: 'st1', role: 'Manager', storeId: 'b1', jti: 'revoked-jti' },
      config.jwtSecret,
      { expiresIn: '15m' }
    );
    const revokedRes = await fetch(`${baseUrl}/api/v1/orders`, {
      headers: { authorization: `Bearer ${revokedJwt}` },
    });
    assert.equal(revokedRes.status, 401);
    assert.equal((await revokedRes.json()).error.code, 'TOKEN_REVOKED');

    const expiredJwt = jwt.sign(
      { userId: 'st1', role: 'Manager', storeId: 'b1' },
      config.jwtSecret,
      { expiresIn: -10 }
    );
    const expiredRes = await fetch(`${baseUrl}/api/v1/orders`, {
      headers: { authorization: `Bearer ${expiredJwt}` },
    });
    assert.equal(expiredRes.status, 401);
    assert.equal((await expiredRes.json()).error.code, 'TOKEN_EXPIRED');

    // 6. Lỗi 403 chặn /internal/* & 404 không tìm thấy endpoint
    const internalRes = await fetch(`${baseUrl}/internal/inventories/deduct`, {
      method: 'POST',
      headers: { authorization: `Bearer ${validJwt}` },
    });
    assert.equal(internalRes.status, 403);
    assert.equal((await internalRes.json()).error.code, 'INTERNAL_ENDPOINT_FORBIDDEN');

    const notFoundRes = await fetch(`${baseUrl}/api/v1/unknown-route`, {
      headers: { authorization: `Bearer ${validJwt}` },
    });
    assert.equal(notFoundRes.status, 404);
    assert.equal((await notFoundRes.json()).error.code, 'NOT_FOUND');

    // 7. Lỗi 502 BAD_GATEWAY khi downstream tắt & 504 GATEWAY_TIMEOUT khi downstream chậm
    const badGwRes = await fetch(`${baseUrl}/api/v1/orders`, {
      headers: { authorization: `Bearer ${validJwt}` },
    });
    assert.equal(badGwRes.status, 502);
    const badGwBody = await badGwRes.json();
    assert.equal(badGwBody.data, null);
    assert.equal(badGwBody.error.code, 'BAD_GATEWAY');

    const timeoutRes = await fetch(`${baseUrl}/api/v1/products`, {
      headers: { authorization: `Bearer ${validJwt}` },
    });
    assert.equal(timeoutRes.status, 504);
    const timeoutBody = await timeoutRes.json();
    assert.equal(timeoutBody.data, null);
    assert.equal(timeoutBody.error.code, 'GATEWAY_TIMEOUT');

    // 8. Rate Limit tách biệt theo X-Client-Platform (mobile limit = 2, web limit = 50)
    // Đã gọi 1 request mobile ở bước trên (không tính /health) -> gọi thêm 2 request để chạm 429
    const m1 = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'x-client-platform': 'mobile' },
    });
    assert.equal(m1.status, 200);
    const m2 = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'x-client-platform': 'mobile' },
    });
    assert.equal(m2.status, 200);
    const m3 = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'x-client-platform': 'mobile' },
    });
    assert.equal(m3.status, 429);
    const m3Body = await m3.json();
    assert.equal(m3Body.data, null);
    assert.equal(m3Body.error.code, 'TOO_MANY_REQUESTS');

    // Kênh web cùng IP vẫn hoạt động bình thường (không bị ảnh hưởng bởi limit mobile)
    const w1 = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'x-client-platform': 'web' },
    });
    assert.equal(w1.status, 200);
  } finally {
    await closeAllServers(servers);
  }
});
