import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

import { createApp as createIdentityApp } from '../src/app.js';
import { config } from '../src/config/index.js';
import { createAuthService } from '../src/services/auth.service.js';
import { createStoreService } from '../src/services/store.service.js';
import { createUserService } from '../src/services/user.service.js';
import { isAccessTokenBlacklisted } from '../src/utils/token.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SERVICE_DIR = path.resolve(TEST_DIR, '..');
const INIT_SQL_PATH = path.join(SERVICE_DIR, 'sql', 'init.sql');
const SEED_BCRYPT_HASH = '$2a$10$Xj5/9Zk8F7DPA14pbGjnduKSMLDWF2uTxpAv1Ypk0o1H/Ukg.sDxy';

const createInMemoryStore = () => {
  const now = Date.now();
  const stores = [
    {
      id: 'b1',
      name: 'Chi nhánh Quận 1',
      address: '123 Nguyễn Huệ, Q.1',
      phone: '028 3822 1111',
      lat: 10.7744,
      lng: 106.7036,
      status: 'ACTIVE',
      createdAt: new Date(now - 86_400_000).toISOString(),
      updatedAt: new Date(now - 86_400_000).toISOString(),
    },
    {
      id: 'b2',
      name: 'Chi nhánh Quận 3',
      address: '45 Võ Văn Tần, Q.3',
      phone: '028 3930 2222',
      lat: 10.7779,
      lng: 106.6897,
      status: 'ACTIVE',
      createdAt: new Date(now - 86_400_000).toISOString(),
      updatedAt: new Date(now - 86_400_000).toISOString(),
    },
  ];

  const users = [
    {
      id: 'u1',
      username: 'admin',
      email: 'admin@storeops.vn',
      passwordHash: SEED_BCRYPT_HASH,
      fullName: 'Quản lý Nguyễn',
      phone: '0900 000 001',
      role: 'Admin',
      storeId: null,
      status: 'ACTIVE',
      createdAt: new Date(now - 86_400_000).toISOString(),
      updatedAt: new Date(now - 86_400_000).toISOString(),
    },
    {
      id: 'st1',
      username: 'minhanh',
      email: 'minhanh@cuahang.vn',
      passwordHash: SEED_BCRYPT_HASH,
      fullName: 'Nguyễn Minh Anh',
      phone: '090 123 4567',
      role: 'Manager',
      storeId: 'b1',
      status: 'ACTIVE',
      createdAt: new Date(now - 86_400_000).toISOString(),
      updatedAt: new Date(now - 86_400_000).toISOString(),
    },
    {
      id: 'st2',
      username: 'hoangnam',
      email: 'hoangnam@cuahang.vn',
      passwordHash: SEED_BCRYPT_HASH,
      fullName: 'Trần Hoàng Nam',
      phone: '091 234 5678',
      role: 'Cashier',
      storeId: 'b1',
      status: 'ACTIVE',
      createdAt: new Date(now - 86_400_000).toISOString(),
      updatedAt: new Date(now - 86_400_000).toISOString(),
    },
    {
      id: 'st3',
      username: 'ngocmai',
      email: 'ngocmai@cuahang.vn',
      passwordHash: SEED_BCRYPT_HASH,
      fullName: 'Lê Ngọc Mai',
      phone: '093 345 6789',
      role: 'Cashier',
      storeId: 'b1',
      status: 'ACTIVE',
      createdAt: new Date(now - 86_400_000).toISOString(),
      updatedAt: new Date(now - 86_400_000).toISOString(),
    },
    {
      id: 'cus1',
      username: 'thuha',
      email: 'thuha@khachhang.vn',
      passwordHash: SEED_BCRYPT_HASH,
      fullName: 'Nguyễn Thu Hà',
      phone: '0912 888 777',
      role: 'Customer',
      storeId: null,
      status: 'ACTIVE',
      createdAt: new Date(now - 86_400_000).toISOString(),
      updatedAt: new Date(now - 86_400_000).toISOString(),
    },
  ];

  // st1 (Manager) active < 5m (phải bị loại khỏi on-duty vì không phải Cashier),
  // st2 (Cashier) active 5m ago (phải có trong on-duty),
  // st3 (Cashier) active 45m ago (phải bị loại vì quá 30 phút).
  const sessions = [
    {
      sessionId: 'ses_mgr_st1',
      userId: 'st1',
      storeId: 'b1',
      role: 'Manager',
      clientPlatform: 'mobile',
      loginAt: new Date(now - 10 * 60_000).toISOString(),
      lastActiveAt: new Date(now - 2 * 60_000).toISOString(),
      logoutAt: null,
    },
    {
      sessionId: 'ses_active_st2',
      userId: 'st2',
      storeId: 'b1',
      role: 'Cashier',
      clientPlatform: 'web',
      loginAt: new Date(now - 20 * 60_000).toISOString(),
      lastActiveAt: new Date(now - 5 * 60_000).toISOString(),
      logoutAt: null,
    },
    {
      sessionId: 'ses_stale_st3',
      userId: 'st3',
      storeId: 'b1',
      role: 'Cashier',
      clientPlatform: 'web',
      loginAt: new Date(now - 90 * 60_000).toISOString(),
      lastActiveAt: new Date(now - 45 * 60_000).toISOString(),
      logoutAt: null,
    },
  ];

  const refreshTokens = [];

  const toStore = (s) => ({
    storeId: s.id,
    name: s.name,
    address: s.address,
    phone: s.phone,
    lat: s.lat,
    lng: s.lng,
    status: s.status,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  });

  const toUser = (u, includePassword = false) => {
    const store = stores.find((s) => s.id === u.storeId);
    const base = {
      userId: u.id,
      username: u.username,
      email: u.email,
      fullName: u.fullName,
      phone: u.phone,
      role: u.role,
      storeId: u.storeId,
      storeName: store?.name ?? null,
      status: u.status,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    };
    return includePassword ? { ...base, passwordHash: u.passwordHash } : base;
  };

  const storeRepo = {
    async findAll(filters = {}, { offset = 0, size = 20 } = {}) {
      let filtered = [...stores];
      if (filters.keyword) {
        const q = filters.keyword.toLowerCase();
        filtered = filtered.filter(
          (s) => s.name.toLowerCase().includes(q) || s.address.toLowerCase().includes(q)
        );
      }
      if (filters.status && filters.status !== 'ALL') {
        filtered = filtered.filter((s) => s.status === filters.status);
      }
      return {
        items: filtered.slice(offset, offset + size).map(toStore),
        total: filtered.length,
      };
    },
    async findAllActiveBrief() {
      return stores.filter((s) => s.status === 'ACTIVE').map(toStore);
    },
    async findById(storeId) {
      const s = stores.find((item) => item.id === storeId);
      return s ? toStore(s) : null;
    },
    async create(payload) {
      const ts = new Date().toISOString();
      const row = { ...payload, createdAt: ts, updatedAt: ts };
      stores.push(row);
      return toStore(row);
    },
    async update(storeId, patch) {
      const row = stores.find((s) => s.id === storeId);
      Object.assign(row, patch, { updatedAt: new Date().toISOString() });
      return toStore(row);
    },
    async countActiveUsersByStore(storeId) {
      return users.filter((u) => u.storeId === storeId && u.status === 'ACTIVE').length;
    },
    async deactivate(storeId) {
      const row = stores.find((s) => s.id === storeId);
      row.status = 'INACTIVE';
      row.updatedAt = new Date().toISOString();
      return toStore(row);
    },
  };

  const userRepo = {
    async findByIdentifierWithPassword(identifier) {
      const q = identifier.toLowerCase();
      const u = users.find(
        (item) => item.username.toLowerCase() === q || item.email.toLowerCase() === q
      );
      return u ? toUser(u, true) : null;
    },
    async findById(userId) {
      const u = users.find((item) => item.id === userId);
      return u ? toUser(u) : null;
    },
    async existsByEmail(email, excludeUserId = null) {
      const q = email.toLowerCase();
      return users.some((u) => u.email.toLowerCase() === q && u.id !== excludeUserId);
    },
    async existsByUsername(username, excludeUserId = null) {
      const q = username.toLowerCase();
      return users.some((u) => u.username.toLowerCase() === q && u.id !== excludeUserId);
    },
    async findAll(filters = {}, { offset = 0, size = 20 } = {}) {
      let filtered = [...users];
      if (filters.role) filtered = filtered.filter((u) => u.role === filters.role);
      if (filters.storeId) filtered = filtered.filter((u) => u.storeId === filters.storeId);
      if (filters.status && filters.status !== 'ALL') {
        filtered = filtered.filter((u) => u.status === filters.status);
      }
      if (filters.keyword) {
        const q = filters.keyword.toLowerCase();
        filtered = filtered.filter(
          (u) =>
            u.fullName.toLowerCase().includes(q) ||
            u.email.toLowerCase().includes(q) ||
            u.username.toLowerCase().includes(q)
        );
      }
      return {
        items: filtered.slice(offset, offset + size).map((u) => toUser(u)),
        total: filtered.length,
      };
    },
    async create(payload) {
      const ts = new Date().toISOString();
      const row = { ...payload, createdAt: ts, updatedAt: ts };
      users.push(row);
      return toUser(row);
    },
    async update(userId, patch) {
      const row = users.find((u) => u.id === userId);
      Object.assign(row, patch, { updatedAt: new Date().toISOString() });
      return toUser(row);
    },
    async deactivate(userId) {
      const row = users.find((u) => u.id === userId);
      row.status = 'INACTIVE';
      row.updatedAt = new Date().toISOString();
      return toUser(row);
    },
    async findStaffByStore(storeId, filters = {}, { offset = 0, size = 20 } = {}) {
      let filtered = users.filter(
        (u) => u.storeId === storeId && (u.role === 'Manager' || u.role === 'Cashier')
      );
      if (filters.role) filtered = filtered.filter((u) => u.role === filters.role);
      if (filters.status && filters.status !== 'ALL') {
        filtered = filtered.filter((u) => u.status === filters.status);
      }
      return {
        items: filtered.slice(offset, offset + size).map((u) => toUser(u)),
        total: filtered.length,
      };
    },
  };

  const sessionRepo = {
    async createSession({ id, userId, storeId, role, clientPlatform }) {
      const ts = new Date().toISOString();
      const s = {
        sessionId: id,
        userId,
        storeId,
        role,
        clientPlatform,
        loginAt: ts,
        lastActiveAt: ts,
        logoutAt: null,
      };
      sessions.push(s);
      return { ...s };
    },
    async findSessionById(sessionId) {
      const s = sessions.find((item) => item.sessionId === sessionId);
      return s ? { ...s } : null;
    },
    async findLatestOpenSessionByUser(userId) {
      const open = sessions
        .filter((s) => s.userId === userId && s.logoutAt === null)
        .sort((a, b) => new Date(b.lastActiveAt) - new Date(a.lastActiveAt));
      return open[0] ? { ...open[0] } : null;
    },
    async createRefreshToken({ id, userId, sessionId, tokenHash, expiresAt }) {
      refreshTokens.push({
        id,
        userId,
        sessionId,
        tokenHash,
        expiresAt: expiresAt instanceof Date ? expiresAt.toISOString() : expiresAt,
        revokedAt: null,
      });
    },
    async findRefreshTokenWithSession(tokenHash) {
      const rt = refreshTokens.find((item) => item.tokenHash === tokenHash);
      if (!rt) return null;
      const s = sessions.find((item) => item.sessionId === rt.sessionId);
      const u = users.find((item) => item.id === rt.userId);
      return {
        ...rt,
        sessionLogoutAt: s?.logoutAt ?? null,
        clientPlatform: s?.clientPlatform ?? 'web',
        user: toUser(u),
      };
    },
    async revokeRefreshTokenById(tokenId) {
      const rt = refreshTokens.find((item) => item.id === tokenId && item.revokedAt === null);
      if (!rt) return false;
      rt.revokedAt = new Date().toISOString();
      return true;
    },
    async revokeRefreshTokensBySession(sessionId) {
      const ts = new Date().toISOString();
      for (const rt of refreshTokens) {
        if (rt.sessionId === sessionId && rt.revokedAt === null) rt.revokedAt = ts;
      }
    },
    async revokeAllUserTokensAndSessions(userId) {
      const ts = new Date().toISOString();
      for (const rt of refreshTokens) {
        if (rt.userId === userId && rt.revokedAt === null) rt.revokedAt = ts;
      }
      for (const s of sessions) {
        if (s.userId === userId && s.logoutAt === null) s.logoutAt = ts;
      }
    },
    async updateHeartbeat(sessionId, userId) {
      const s = sessions.find(
        (item) => item.sessionId === sessionId && item.userId === userId && item.logoutAt === null
      );
      if (!s) return null;
      s.lastActiveAt = new Date().toISOString();
      return { ...s };
    },
    async closeSession(sessionId, userId) {
      const s = sessions.find(
        (item) => item.sessionId === sessionId && item.userId === userId && item.logoutAt === null
      );
      if (s) s.logoutAt = new Date().toISOString();
      await this.revokeRefreshTokensBySession(sessionId);
      return s ? { ...s } : this.findSessionById(sessionId);
    },
    async findOnDutyCashiers(storeId, windowMinutes, { offset = 0, size = 20 } = {}) {
      const cutoff = Date.now() - windowMinutes * 60_000;
      const byUser = new Map();
      for (const s of sessions) {
        if (s.storeId !== storeId || s.role !== 'Cashier' || s.logoutAt !== null) continue;
        if (new Date(s.lastActiveAt).getTime() < cutoff) continue;
        const u = users.find((item) => item.id === s.userId);
        if (!u || u.role !== 'Cashier' || u.status !== 'ACTIVE') continue;
        const prev = byUser.get(u.id);
        if (!prev || new Date(s.lastActiveAt) > new Date(prev.lastActiveAt)) {
          byUser.set(u.id, {
            userId: u.id,
            username: u.username,
            fullName: u.fullName,
            role: u.role,
            phone: u.phone,
            email: u.email,
            storeId: s.storeId,
            sessionId: s.sessionId,
            clientPlatform: s.clientPlatform,
            loginAt: s.loginAt,
            lastActiveAt: s.lastActiveAt,
          });
        }
      }
      const items = [...byUser.values()];
      return {
        items: items.slice(offset, offset + size),
        total: items.length,
      };
    },
  };

  return { storeRepo, userRepo, sessionRepo, runInTx: async (work) => work({}) };
};

const startTestServers = async () => {
  const deps = createInMemoryStore();
  const authSvc = createAuthService(deps);
  const userSvc = createUserService(deps);
  const storeSvc = createStoreService(deps);
  const healthSvc = {
    async getStatus() {
      return { service: 'identity-service', status: 'UP', port: 0 };
    },
  };

  const identityApp = createIdentityApp({ authSvc, userSvc, storeSvc, healthSvc });
  const identityServer = await new Promise((resolve) => {
    const s = identityApp.listen(0, '127.0.0.1', () => resolve(s));
  });
  const idPort = identityServer.address().port;

  process.env.IDENTITY_SERVICE_URL = `http://127.0.0.1:${idPort}`;
  process.env.REDIS_URL = '';
  const { createApp: createGatewayApp } = await import('../../api-gateway/src/app.js');
  const gatewayApp = createGatewayApp();
  const gatewayServer = await new Promise((resolve) => {
    const s = gatewayApp.listen(0, '127.0.0.1', () => resolve(s));
  });

  return {
    baseUrl: `http://127.0.0.1:${gatewayServer.address().port}`,
    identityUrl: `http://127.0.0.1:${idPort}`,
    deps,
    close: async () => {
      await new Promise((r) => gatewayServer.close(r));
      await new Promise((r) => identityServer.close(r));
    },
  };
};

test('sql/init.sql defines IdentityDB schema, 4 roles, and valid bcrypt hash for 123456', () => {
  const sql = fs.readFileSync(INIT_SQL_PATH, 'utf8');
  assert.match(sql, /CREATE DATABASE \[IdentityDB\]/);
  for (const table of ['dbo.stores', 'dbo.users', 'dbo.user_sessions', 'dbo.refresh_tokens']) {
    assert.ok(sql.includes(table), `Missing table ${table}`);
  }
  for (const role of ["N'Admin'", "N'Manager'", "N'Cashier'", "N'Customer'"]) {
    assert.ok(sql.includes(role), `Missing role ${role}`);
  }
  assert.ok(!sql.includes("N'STAFF'"), 'Legacy STAFF role must not appear in IdentityDB');
  assert.equal(bcrypt.compareSync('123456', SEED_BCRYPT_HASH), true);
});

test('Identity Service full API flow through API Gateway', async () => {
  const ctx = await startTestServers();
  try {
    const request = async (url, { method = 'GET', token, body, platform = 'web' } = {}) => {
      const headers = { 'x-client-platform': platform };
      if (token) headers.authorization = `Bearer ${token}`;
      if (body !== undefined) headers['content-type'] = 'application/json';
      const res = await fetch(`${ctx.baseUrl}${url}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, body: await res.json() };
    };

    // 1. Health check nội bộ
    const idHealth = await fetch(`${ctx.identityUrl}/health`);
    assert.equal(idHealth.status, 200);
    const idHealthBody = await idHealth.json();
    assert.equal(idHealthBody.data.status, 'UP');
    assert.equal(idHealthBody.error, null);

    // 2. Đăng nhập sai username & sai mật khẩu đều trả 401 thông báo chung
    const badUser = await request('/api/v1/auth/login', {
      method: 'POST',
      body: { username: 'khongtontai', password: '123456' },
    });
    assert.equal(badUser.status, 401);
    assert.equal(badUser.body.data, null);
    assert.equal(badUser.body.error.message, 'Tên đăng nhập hoặc mật khẩu không chính xác');

    const badPass = await request('/api/v1/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'wrong' },
    });
    assert.equal(badPass.status, 401);
    assert.equal(badPass.body.error.message, 'Tên đăng nhập hoặc mật khẩu không chính xác');

    // 3. Đăng nhập thành công -> JWT chứa userId, role, storeId
    const adminLogin = await request('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'admin@storeops.vn', password: '123456' },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.body.error, null);
    const adminToken = adminLogin.body.data.accessToken;
    const adminDecoded = jwt.verify(adminToken, config.jwt.secret);
    assert.equal(adminDecoded.userId, 'u1');
    assert.equal(adminDecoded.role, 'Admin');
    assert.equal(adminDecoded.storeId, null);

    const mgrLogin = await request('/api/v1/auth/login', {
      method: 'POST',
      platform: 'mobile',
      body: { username: 'minhanh', password: '123456' },
    });
    assert.equal(mgrLogin.status, 200);
    const mgrToken = mgrLogin.body.data.accessToken;
    const mgrDecoded = jwt.verify(mgrToken, config.jwt.secret);
    assert.equal(mgrDecoded.userId, 'st1');
    assert.equal(mgrDecoded.role, 'Manager');
    assert.equal(mgrDecoded.storeId, 'b1');

    const cashierLogin = await request('/api/v1/auth/login', {
      method: 'POST',
      body: { username: 'hoangnam', password: '123456' },
    });
    assert.equal(cashierLogin.status, 200);
    const cashierToken = cashierLogin.body.data.accessToken;
    const cashierRefresh1 = cashierLogin.body.data.refreshToken;

    // 4. GET /api/v1/auth/me & /auth/me
    const me = await request('/api/v1/auth/me', { token: cashierToken });
    assert.equal(me.status, 200);
    assert.equal(me.body.data.userId, 'st2');
    assert.equal(me.body.data.role, 'Cashier');

    // 5. Heartbeat (chỉ Cashier được phép)
    const mgrHb = await request('/api/v1/auth/heartbeat', {
      method: 'POST',
      token: mgrToken,
    });
    assert.equal(mgrHb.status, 403);

    const cashierHb = await request('/api/v1/auth/heartbeat', {
      method: 'POST',
      token: cashierToken,
    });
    assert.equal(cashierHb.status, 200);
    assert.equal(cashierHb.body.data.userId, 'st2');

    // 6. Refresh Token rotation
    const refreshed = await request('/api/v1/auth/refresh', {
      method: 'POST',
      body: { refreshToken: cashierRefresh1 },
    });
    assert.equal(refreshed.status, 200);
    const cashierToken2 = refreshed.body.data.accessToken;
    const cashierRefresh2 = refreshed.body.data.refreshToken;
    assert.notEqual(cashierRefresh2, cashierRefresh1);

    const replayOld = await request('/api/v1/auth/refresh', {
      method: 'POST',
      body: { refreshToken: cashierRefresh1 },
    });
    assert.equal(replayOld.status, 401);

    // 7. Phân quyền chi nhánh BR-ID-04 & on-duty 30 phút
    const mgrOwnStaff = await request('/api/v1/stores/b1/staff', { token: mgrToken });
    assert.equal(mgrOwnStaff.status, 200);
    assert.ok(mgrOwnStaff.body.meta.total >= 3);

    const mgrOtherStaff = await request('/api/v1/stores/b2/staff', { token: mgrToken });
    assert.equal(mgrOtherStaff.status, 403);

    const mgrOtherOnDuty = await request('/api/v1/stores/b2/staff/on-duty', { token: mgrToken });
    assert.equal(mgrOtherOnDuty.status, 403);

    const onDuty = await request('/api/v1/stores/b1/staff/on-duty', { token: mgrToken });
    assert.equal(onDuty.status, 200);
    assert.equal(onDuty.body.data.length, 1);
    assert.equal(onDuty.body.data[0].userId, 'st2');
    assert.equal(onDuty.body.data[0].role, 'Cashier');
    assert.ok(onDuty.body.data[0].loginAt);

    // 8. Logout ghi logoutAt & thu hồi token
    const cashier2Decoded = jwt.decode(cashierToken2);
    const logoutRes = await request('/api/v1/auth/logout', {
      method: 'POST',
      token: cashierToken2,
      body: { refreshToken: cashierRefresh2 },
    });
    assert.equal(logoutRes.status, 200);
    assert.equal(logoutRes.body.data.loggedOut, true);
    assert.ok(logoutRes.body.data.logoutAt);
    assert.equal(await isAccessTokenBlacklisted(cashier2Decoded.jti), true);

    const afterLogoutRefresh = await request('/api/v1/auth/refresh', {
      method: 'POST',
      body: { refreshToken: cashierRefresh2 },
    });
    assert.equal(afterLogoutRefresh.status, 401);

    // 9. CRUD Users (Admin) + Reject legacy STAFF role + Pagination
    const usersList = await request('/api/v1/users?page=1&size=999', { token: adminToken });
    assert.equal(usersList.status, 200);
    assert.equal(usersList.body.meta.size, 100);
    assert.equal(usersList.body.meta.page, 1);

    const invalidRoleUser = await request('/api/v1/users', {
      method: 'POST',
      token: adminToken,
      body: {
        fullName: 'Test Staff',
        email: 'staff@cuahang.vn',
        password: '123456',
        role: 'STAFF',
        storeId: 'b1',
      },
    });
    assert.equal(invalidRoleUser.status, 400);

    const createdUser = await request('/api/v1/users', {
      method: 'POST',
      token: adminToken,
      body: {
        fullName: 'Thu ngân Mới',
        phone: '0988 111 222',
        email: 'thunganmoi@cuahang.vn',
        password: '123456',
        role: 'Cashier',
        storeId: 'b2',
      },
    });
    assert.equal(createdUser.status, 201);
    const newUserId = createdUser.body.data.userId;

    const fetchedUser = await request(`/api/v1/users/${newUserId}`, { token: adminToken });
    assert.equal(fetchedUser.status, 200);
    assert.equal(fetchedUser.body.data.email, 'thunganmoi@cuahang.vn');

    const updatedUser = await request(`/api/v1/users/${newUserId}`, {
      method: 'PUT',
      token: adminToken,
      body: { fullName: 'Thu ngân Cập nhật', role: 'Manager', storeId: 'b2' },
    });
    assert.equal(updatedUser.status, 200);
    assert.equal(updatedUser.body.data.role, 'Manager');

    const deletedUser = await request(`/api/v1/users/${newUserId}`, {
      method: 'DELETE',
      token: adminToken,
    });
    assert.equal(deletedUser.status, 200);
    assert.equal(deletedUser.body.data.status, 'INACTIVE');

    // 10. CRUD Stores (Admin)
    const storesList = await request('/api/v1/stores?page=1&size=10', { token: mgrToken });
    assert.equal(storesList.status, 200);
    assert.equal(storesList.body.data.length, 2);

    const createdStore = await request('/api/v1/stores', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Chi nhánh Bình Thạnh',
        address: '100 Điện Biên Phủ, Bình Thạnh',
        phone: '028 3511 4444',
        lat: 10.8012,
        lng: 106.7112,
      },
    });
    assert.equal(createdStore.status, 201);
    const newStoreId = createdStore.body.data.storeId;

    const getStore = await request(`/api/v1/stores/${newStoreId}`, { token: adminToken });
    assert.equal(getStore.status, 200);

    const updateStore = await request(`/api/v1/stores/${newStoreId}`, {
      method: 'PUT',
      token: adminToken,
      body: { name: 'Chi nhánh Bình Thạnh Mới' },
    });
    assert.equal(updateStore.status, 200);
    assert.equal(updateStore.body.data.name, 'Chi nhánh Bình Thạnh Mới');

    const deleteStore = await request(`/api/v1/stores/${newStoreId}`, {
      method: 'DELETE',
      token: adminToken,
    });
    assert.equal(deleteStore.status, 200);
    assert.equal(deleteStore.body.data.status, 'INACTIVE');

    // 11. Internal endpoints hoạt động nội bộ và bị Gateway chặn từ bên ngoài
    const internalBlocked = await request('/internal/stores', { token: adminToken });
    assert.equal(internalBlocked.status, 403);

    const internalDirect = await fetch(`${ctx.identityUrl}/internal/stores`);
    assert.equal(internalDirect.status, 200);
    const internalDirectBody = await internalDirect.json();
    assert.ok(Array.isArray(internalDirectBody.data));
  } finally {
    await ctx.close();
  }
});

