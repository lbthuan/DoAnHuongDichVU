/**
 * Identity Service v1 Routes — Xác thực Web POS & Heartbeat 5 phút (FR-ID-01, FR-ID-02, FR-ID-03, FR-ID-09, FR-ID-10).
 * Toàn bộ API xác thực (Web POS và Mobile) dùng /api/v1/auth/*.
 */
import crypto from 'node:crypto';
import { readJsonBody } from '../http/respond.mjs';
import { authenticate, signToken, verifyToken } from '../middleware/auth.mjs';
import { verifyPassword, hashPassword } from '../utils/password.mjs';
import { AppError, badRequest, unauthorized } from '../utils/errors.mjs';
import { newId } from '../utils/ids.mjs';
import { DEFAULT_STAFF_PASSWORD, ROLE_PRESETS, accountRoleOf, emptyPermissions, roleKeyOf } from '../db/rows.mjs';
import {
  findAccountByEmail,
  findAccountByUserId,
  findStaffRow,
  findStaffRowByEmail,
  getStaffBranchIds,
  getStaffPermissions,
  insertAccount,
  setPermissions,
  updateStaffRow,
} from '../repositories/staff.repository.mjs';
import { findBranch } from '../repositories/catalog.repository.mjs';
import { withTransaction } from '../db/connection.mjs';
import * as authService from '../services/auth.service.mjs';

const asText = (v) => (typeof v === 'string' ? v.trim() : '');

/** Ánh xạ vai trò nội bộ sang 4 vai trò chuẩn SOA (ADMIN, MANAGER, CASHIER, CUSTOMER). */
export const mapSoaRole = (accountRole, staffRow) => {
  if (accountRole === 'ADMIN') return 'ADMIN';
  if (accountRole === 'MANAGER' || staffRow?.role === 'Quản lý') return 'MANAGER';
  if (accountRole === 'CUSTOMER') return 'CUSTOMER';
  return 'CASHIER';
};

const signRefreshToken = (userId, sessionId) =>
  signToken(userId, { typ: 'refresh', sessionId });

const ensureProvisionedAccount = async (db, loginId) => {
  let account =
    (await findAccountByEmail(db, loginId)) ??
    (await findAccountByUserId(db, loginId));
  if (account) return account;

  const staff = await findStaffRowByEmail(db, loginId);
  if (!staff) return null;
  if (staff.status === 'LOCKED') {
    throw new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản đã bị khoá.');
  }
  return withTransaction(async (tx) => {
    await insertAccount(tx, {
      userId: staff.id,
      staffId: staff.id,
      name: staff.name,
      email: staff.email,
      passwordHash: hashPassword(DEFAULT_STAFF_PASSWORD),
      role: accountRoleOf(staff.role),
      branchId: staff.branch_id,
    });
    await setPermissions(tx, staff.id, ROLE_PRESETS[roleKeyOf(staff.role)]);
    return findAccountByUserId(tx, staff.id);
  });
};

export const registerAuthV1Routes = (router) => {
  // 1. POST /api/v1/auth/login
  router.post(
    '/api/v1/auth/login',
    async ({ db, req }) => {
      const body = await readJsonBody(req);
      const loginId = asText(body.email || body.username).toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';
      if (!loginId || !password) {
        throw badRequest('Vui lòng nhập email/tên đăng nhập và mật khẩu.');
      }

      const account = await ensureProvisionedAccount(db, loginId);
      if (!account || !verifyPassword(account.password_hash, password)) {
        throw new AppError(
          401,
          'INVALID_CREDENTIALS',
          'Tên đăng nhập hoặc mật khẩu không chính xác'
        );
      }

      const staff = account.staff_id ? await findStaffRow(db, account.staff_id) : null;
      if (account.staff_id && (!staff || staff.deleted_at)) {
        throw new AppError(
          401,
          'INVALID_CREDENTIALS',
          'Tên đăng nhập hoặc mật khẩu không chính xác'
        );
      }
      if (staff?.status === 'LOCKED') {
        throw new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản đã bị khoá.');
      }

      const storeId = staff?.branch_id ?? account.branch_id ?? null;
      const soaRole = mapSoaRole(account.role, staff);
      const clientPlatform =
        asText(req.headers['x-client-platform']).toLowerCase() === 'mobile' ? 'mobile' : 'web';
      const now = new Date();
      const sessionId = newId('ses');

      await db
        .run(
          `INSERT INTO user_sessions
             (id, user_id, store_id, role, client_platform, login_at, last_active_at, logout_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
          sessionId,
          account.user_id,
          storeId,
          soaRole,
          clientPlatform,
          now,
          now
        )
        .catch(() => {});

      if (staff) {
        await updateStaffRow(db, staff.id, {
          lastLoginAt: now,
          lastActiveAt: now,
        });
        if (clientPlatform === 'web') {
          await db
            .run(
              'UPDATE staff SET is_logged_in_pos = 1, last_active_pos_at = ? WHERE id = ?',
              now,
              staff.id
            )
            .catch(() => {});
        }
      }

      const branch = storeId ? await findBranch(db, storeId) : null;
      const assignedBranchIds = staff ? await getStaffBranchIds(db, staff.id) : [];
      const branchIds = staff
        ? assignedBranchIds.length > 0
          ? assignedBranchIds
          : staff.branch_id
            ? [staff.branch_id]
            : []
        : [];
      const permissions = staff ? await getStaffPermissions(db, staff.id) : undefined;
      const accessToken = signToken(account.user_id, {
        role: soaRole,
        storeId,
        sessionId,
      });
      const refreshToken = signRefreshToken(account.user_id, sessionId);

      return {
        data: {
          accessToken,
          refreshToken,
          sessionId,
          user: {
            userId: account.user_id,
            fullName: staff?.name ?? account.name,
            email: staff?.email ?? account.email,
            phone: staff?.phone ?? account.phone ?? '',
            role: soaRole,
            storeId,
            storeName: branch?.name ?? null,
            staffRole: staff?.role ?? null,
            branchIds,
            ...(permissions ? { permissions } : {}),
          },
        },
      };
    },
    { public: true }
  );

  // 2. POST /api/v1/auth/heartbeat — Web POS gọi mỗi 5 phút (FR-ID-09)
  router.post(
    '/api/v1/auth/heartbeat',
    async ({ db, req, auth }) => {
      const now = new Date();
      const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim();
      const payload = token ? verifyToken(token) : null;
      const sessionId = payload?.sessionId ?? null;

      let updatedSessions = 0;
      if (sessionId) {
        const res = await db
          .run(
            `UPDATE user_sessions
             SET last_active_at = ?
             WHERE id = ? AND user_id = ? AND logout_at IS NULL`,
            now,
            sessionId,
            auth.id
          )
          .catch(() => ({ changes: 0 }));
        updatedSessions = res.changes;
      }
      if (!updatedSessions) {
        const latest = await db
          .get(
            `SELECT TOP 1 id FROM user_sessions
             WHERE user_id = ? AND logout_at IS NULL
             ORDER BY last_active_at DESC`,
            auth.id
          )
          .catch(() => null);
        if (latest) {
          await db.run('UPDATE user_sessions SET last_active_at = ? WHERE id = ?', now, latest.id);
        } else {
          const staff = auth.staffId ? await findStaffRow(db, auth.staffId) : null;
          await db
            .run(
              `INSERT INTO user_sessions
                 (id, user_id, store_id, role, client_platform, login_at, last_active_at, logout_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
              newId('ses'),
              auth.id,
              auth.branchId,
              mapSoaRole(auth.role, staff),
              'web',
              now,
              now
            )
            .catch(() => {});
        }
      }

      if (auth.staffId) {
        await db
          .run(
            `UPDATE staff
             SET last_active_at = ?, last_active_pos_at = ?, is_logged_in_pos = 1
             WHERE id = ?`,
            now,
            now,
            auth.staffId
          )
          .catch(() => {});
      }

      return {
        data: {
          userId: auth.id,
          storeId: auth.branchId,
          lastActiveAt: now.toISOString(),
          intervalSeconds: 300,
        },
      };
    },
    { permission: null }
  );

  // 3. POST /api/v1/auth/logout (FR-ID-02)
  router.post(
    '/api/v1/auth/logout',
    async ({ db, req, auth }) => {
      const now = new Date();
      const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim();
      const payload = token ? verifyToken(token) : null;
      if (payload?.sessionId) {
        await db
          .run(
            'UPDATE user_sessions SET logout_at = ? WHERE id = ? AND user_id = ?',
            now,
            payload.sessionId,
            auth.id
          )
          .catch(() => {});
      } else {
        await db
          .run(
            'UPDATE user_sessions SET logout_at = ? WHERE user_id = ? AND logout_at IS NULL',
            now,
            auth.id
          )
          .catch(() => {});
      }

      if (auth.staffId) {
        await db
          .run('UPDATE staff SET is_logged_in_pos = 0 WHERE id = ?', auth.staffId)
          .catch(() => {});
      }

      return { data: { loggedOut: true, logoutAt: now.toISOString() } };
    },
    { permission: null }
  );

  // 4. POST /api/v1/auth/refresh (FR-ID-10)
  router.post(
    '/api/v1/auth/refresh',
    async ({ db, req }) => {
      const body = await readJsonBody(req);
      const refreshToken = asText(body.refreshToken);
      if (!refreshToken) throw badRequest('Thiếu refreshToken.');

      const payload = verifyToken(refreshToken);
      if (!payload?.sub) throw unauthorized('Refresh token không hợp lệ hoặc đã hết hạn.');

      if (payload.sessionId) {
        const session = await db
          .get(
            'SELECT logout_at FROM user_sessions WHERE id = ? AND user_id = ?',
            payload.sessionId,
            payload.sub
          )
          .catch(() => null);
        if (session?.logout_at) {
          throw unauthorized('Phiên đăng nhập đã được đăng xuất.');
        }
      }

      const account = await findAccountByUserId(db, payload.sub);
      if (!account) throw unauthorized('Tài khoản không tồn tại.');
      const staff = account.staff_id ? await findStaffRow(db, account.staff_id) : null;
      if (staff?.status === 'LOCKED') {
        throw new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản đã bị khoá.');
      }
      if (account.staff_id && (!staff || staff.deleted_at)) {
        throw unauthorized('Tài khoản không còn hoạt động.');
      }

      const storeId = staff?.branch_id ?? account.branch_id ?? null;
      const soaRole = mapSoaRole(account.role, staff);
      const sessionId = payload.sessionId ?? crypto.randomUUID().slice(0, 12);

      return {
        data: {
          accessToken: signToken(account.user_id, { role: soaRole, storeId, sessionId }),
          refreshToken: signRefreshToken(account.user_id, sessionId),
        },
      };
    },
    { public: true }
  );

  // 5. GET /api/v1/auth/me (FR-ID-03)
  router.get(
    '/api/v1/auth/me',
    async ({ db, auth }) => {
      const staff = auth.staffId ? await findStaffRow(db, auth.staffId) : null;
      const branch = auth.branchId ? await findBranch(db, auth.branchId) : null;
      const assignedBranchIds = staff ? await getStaffBranchIds(db, staff.id) : [];
      const branchIds = staff
        ? assignedBranchIds.length > 0
          ? assignedBranchIds
          : staff.branch_id
            ? [staff.branch_id]
            : []
        : auth.branchIds ?? [];
      const permissions = staff ? await getStaffPermissions(db, staff.id) : undefined;
      return {
        data: {
          userId: auth.id,
          fullName: auth.name,
          email: auth.email,
          phone: staff?.phone ?? '',
          role: mapSoaRole(auth.role, staff),
          storeId: auth.branchId,
          storeName: branch?.name ?? null,
          staffRole: staff?.role ?? auth.staffRole ?? null,
          branchIds,
          ...(permissions ? { permissions } : {}),
        },
      };
    },
    { permission: null }
  );

  // 6. Hồ sơ cá nhân + đổi/quên mật khẩu (FR-ID-04 → FR-ID-08)
  router.get(
    '/api/v1/auth/profile',
    async ({ db, auth }) => authService.profile(db, auth),
    { permission: null }
  );

  router.patch(
    '/api/v1/auth/profile',
    async ({ db, auth, req }) =>
      authService.updateProfile(db, auth, await readJsonBody(req)),
    { permission: null }
  );

  router.post(
    '/api/v1/auth/change-password/code',
    async ({ db, auth, req }) =>
      authService.requestPasswordChangeCode(db, auth, await readJsonBody(req)),
    { permission: null }
  );

  router.post(
    '/api/v1/auth/change-password',
    async ({ db, auth, req }) =>
      authService.changePassword(db, auth, await readJsonBody(req)),
    { permission: null }
  );

  router.post(
    '/api/v1/auth/forgot-password/code',
    async ({ db, req }) =>
      authService.requestForgotPasswordCode(db, await readJsonBody(req)),
    { public: true }
  );

  router.post(
    '/api/v1/auth/forgot-password',
    async ({ db, req }) =>
      authService.resetForgotPassword(db, await readJsonBody(req)),
    { public: true }
  );

  // INTERNAL: GET /internal/auth/verify — các microservice khác ủy quyền xác thực token & quyền
  router.get(
    '/internal/auth/verify',
    async ({ db, req }) => {
      const auth = await authenticate(db, req);
      const permissions = emptyPermissions();
      if (auth.staffId) {
        const rows = await db.all(
          'SELECT permission, enabled FROM staff_permissions WHERE staff_id = ?',
          auth.staffId
        );
        for (const row of rows) {
          permissions[row.permission] = !!row.enabled;
        }
      }
      return { data: { ...auth, permissions } };
    },
    { internal: true }
  );
};
