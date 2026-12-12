import assert from 'node:assert/strict';

const BASE_URL = (process.env.GATEWAY_URL || 'http://localhost:5000').replace(/\/$/, '');

const call = async (path, { method = 'GET', token, body, platform = 'web', headers = {} } = {}) => {
  const reqHeaders = {
    'x-client-platform': platform,
    ...headers,
  };
  if (token) reqHeaders.authorization = `Bearer ${token}`;
  if (body !== undefined) reqHeaders['content-type'] = 'application/json';

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const json = await res.json();
  return { status: res.status, headers: res.headers, body: json };
};

const main = async () => {
  console.log(`Kiểm thử luồng API Gateway tại ${BASE_URL}...\n`);

  // 1. Health
  const health = await call('/health');
  assert.equal(health.status, 200);
  assert.ok(health.headers.get('x-trace-id'));
  console.log('1. GET /health ->', health.status, health.body.data.status);

  // 2. Login Cashier & Manager
  const cashierLogin = await call('/api/v1/auth/login', {
    method: 'POST',
    body: { username: 'hoangnam', password: '123456' },
  });
  assert.equal(cashierLogin.status, 200);
  const { accessToken, refreshToken, sessionId } = cashierLogin.body.data;
  console.log('2a. POST /api/v1/auth/login (Cashier) ->', cashierLogin.status);

  const managerLogin = await call('/api/v1/auth/login', {
    method: 'POST',
    platform: 'mobile',
    body: { username: 'minhanh', password: '123456' },
  });
  assert.equal(managerLogin.status, 200);
  const managerToken = managerLogin.body.data.accessToken;
  console.log('2b. POST /api/v1/auth/login (Manager/mobile) ->', managerLogin.status);

  // 3. /auth/me (kèm thử giả mạo header)
  const me = await call('/api/v1/auth/me', {
    token: accessToken,
    headers: { 'x-user-role': 'Admin', 'x-store-id': 'b3' },
  });
  assert.equal(me.status, 200);
  assert.equal(me.body.data.role, 'Cashier');
  console.log('3. GET /api/v1/auth/me ->', me.status, me.body.data.username, me.body.data.role);

  // 4. Heartbeat
  const hb = await call('/api/v1/auth/heartbeat', {
    method: 'POST',
    token: accessToken,
    body: { sessionId },
  });
  assert.equal(hb.status, 200);
  console.log('4. POST /api/v1/auth/heartbeat ->', hb.status, hb.body.data.lastActiveAt);

  // 5. Staff on-duty
  const onDuty = await call('/api/v1/stores/b1/staff/on-duty', {
    token: managerToken,
    platform: 'mobile',
  });
  assert.equal(onDuty.status, 200);
  console.log('5. GET /api/v1/stores/b1/staff/on-duty ->', onDuty.status, `count=${onDuty.body.data.length}`);

  // 6. Refresh
  const refreshed = await call('/api/v1/auth/refresh', {
    method: 'POST',
    body: { refreshToken },
  });
  assert.equal(refreshed.status, 200);
  const accessToken2 = refreshed.body.data.accessToken;
  const refreshToken2 = refreshed.body.data.refreshToken;
  console.log('6. POST /api/v1/auth/refresh ->', refreshed.status);

  // 7. Logout & verify revoked
  const logout = await call('/api/v1/auth/logout', {
    method: 'POST',
    token: accessToken2,
    body: { sessionId, refreshToken: refreshToken2 },
  });
  assert.equal(logout.status, 200);
  console.log('7. POST /api/v1/auth/logout ->', logout.status, logout.body.data.logoutAt);

  const afterLogout = await call('/api/v1/auth/me', { token: accessToken2 });
  assert.equal(afterLogout.status, 401);
  console.log('8. GET /api/v1/auth/me sau logout ->', afterLogout.status, afterLogout.body.error.code);

  console.log('\nHoàn tất kiểm thử toàn bộ luồng thành công!');
};

main().catch((err) => {
  console.error('Lỗi kiểm thử:', err);
  process.exit(1);
});

