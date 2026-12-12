import { getDatabase } from '../db/connection.js';

const toIso = (value) => (value instanceof Date ? value.toISOString() : value ?? null);

const mapSessionRow = (row) => {
  if (!row) return null;
  return {
    sessionId: row.id,
    userId: row.user_id,
    storeId: row.store_id ?? null,
    role: row.role,
    clientPlatform: row.client_platform,
    loginAt: toIso(row.login_at),
    lastActiveAt: toIso(row.last_active_at),
    logoutAt: toIso(row.logout_at),
  };
};

export const sessionRepository = {
  async createSession({ id, userId, storeId = null, role, clientPlatform = 'web' }, db = getDatabase()) {
    await db.run(
      `INSERT INTO dbo.user_sessions
         (id, user_id, store_id, role, client_platform, login_at, last_active_at, logout_at)
       VALUES (?, ?, ?, ?, ?, SYSUTCDATETIME(), SYSUTCDATETIME(), NULL)`,
      id,
      userId,
      storeId,
      role,
      clientPlatform
    );
    return this.findSessionById(id, db);
  },

  async findSessionById(sessionId, db = getDatabase()) {
    const row = await db.get(
      `SELECT id, user_id, store_id, role, client_platform, login_at, last_active_at, logout_at
       FROM dbo.user_sessions
       WHERE id = ?`,
      sessionId
    );
    return mapSessionRow(row);
  },

  async findLatestOpenSessionByUser(userId, db = getDatabase()) {
    const row = await db.get(
      `SELECT TOP 1 id, user_id, store_id, role, client_platform, login_at, last_active_at, logout_at
       FROM dbo.user_sessions
       WHERE user_id = ? AND logout_at IS NULL
       ORDER BY last_active_at DESC, login_at DESC`,
      userId
    );
    return mapSessionRow(row);
  },

  async createRefreshToken({ id, userId, sessionId, tokenHash, expiresAt }, db = getDatabase()) {
    await db.run(
      `INSERT INTO dbo.refresh_tokens (id, user_id, session_id, token_hash, expires_at, revoked_at, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, SYSUTCDATETIME())`,
      id,
      userId,
      sessionId,
      tokenHash,
      expiresAt
    );
  },

  async findRefreshTokenWithSession(tokenHash, db = getDatabase()) {
    const row = await db.get(
      `SELECT rt.id AS rt_id, rt.user_id, rt.session_id, rt.expires_at, rt.revoked_at,
              s.logout_at AS session_logout_at, s.store_id AS session_store_id, s.client_platform,
              u.username, u.email, u.full_name, u.phone, u.role, u.store_id, u.status AS user_status,
              st.name AS store_name
       FROM dbo.refresh_tokens rt
       JOIN dbo.user_sessions s ON s.id = rt.session_id
       JOIN dbo.users u ON u.id = rt.user_id
       LEFT JOIN dbo.stores st ON st.id = u.store_id
       WHERE rt.token_hash = ?`,
      tokenHash
    );
    if (!row) return null;
    return {
      id: row.rt_id,
      userId: row.user_id,
      sessionId: row.session_id,
      expiresAt: toIso(row.expires_at),
      revokedAt: toIso(row.revoked_at),
      sessionLogoutAt: toIso(row.session_logout_at),
      clientPlatform: row.client_platform,
      user: {
        userId: row.user_id,
        username: row.username,
        email: row.email,
        fullName: row.full_name,
        phone: row.phone ?? null,
        role: row.role,
        storeId: row.store_id ?? null,
        storeName: row.store_name ?? null,
        status: row.user_status,
      },
    };
  },

  async revokeRefreshTokenById(tokenId, db = getDatabase()) {
    const result = await db.run(
      `UPDATE dbo.refresh_tokens
       SET revoked_at = SYSUTCDATETIME()
       WHERE id = ? AND revoked_at IS NULL`,
      tokenId
    );
    return result.changes > 0;
  },

  async revokeRefreshTokensBySession(sessionId, db = getDatabase()) {
    await db.run(
      `UPDATE dbo.refresh_tokens
       SET revoked_at = SYSUTCDATETIME()
       WHERE session_id = ? AND revoked_at IS NULL`,
      sessionId
    );
  },

  async revokeAllUserTokensAndSessions(userId, db = getDatabase()) {
    await db.run(
      `UPDATE dbo.refresh_tokens
       SET revoked_at = SYSUTCDATETIME()
       WHERE user_id = ? AND revoked_at IS NULL`,
      userId
    );
    await db.run(
      `UPDATE dbo.user_sessions
       SET logout_at = SYSUTCDATETIME()
       WHERE user_id = ? AND logout_at IS NULL`,
      userId
    );
  },

  async updateHeartbeat(sessionId, userId, db = getDatabase()) {
    const result = await db.run(
      `UPDATE dbo.user_sessions
       SET last_active_at = SYSUTCDATETIME()
       WHERE id = ? AND user_id = ? AND logout_at IS NULL`,
      sessionId,
      userId
    );
    if (result.changes === 0) return null;
    return this.findSessionById(sessionId, db);
  },

  async closeSession(sessionId, userId, db = getDatabase()) {
    await db.run(
      `UPDATE dbo.user_sessions
       SET logout_at = SYSUTCDATETIME()
       WHERE id = ? AND user_id = ? AND logout_at IS NULL`,
      sessionId,
      userId
    );
    await this.revokeRefreshTokensBySession(sessionId, db);
    return this.findSessionById(sessionId, db);
  },

  async findOnDutyCashiers(
    storeId,
    windowMinutes,
    pagination = { offset: 0, size: 20 },
    db = getDatabase()
  ) {
    const countRow = await db.get(
      `SELECT COUNT(DISTINCT u.id) AS total
       FROM dbo.user_sessions s
       JOIN dbo.users u ON u.id = s.user_id
       WHERE s.store_id = ?
         AND s.role = N'Cashier'
         AND u.role = N'Cashier'
         AND u.status = N'ACTIVE'
         AND s.logout_at IS NULL
         AND s.last_active_at >= DATEADD(MINUTE, -?, SYSUTCDATETIME())`,
      storeId,
      windowMinutes
    );
    const total = Number(countRow?.total ?? 0);

    const rows = await db.all(
      `WITH ranked AS (
         SELECT s.id AS session_id,
                u.id AS user_id,
                u.username,
                u.full_name,
                u.phone,
                u.email,
                u.role,
                s.store_id,
                s.client_platform,
                s.login_at,
                s.last_active_at,
                ROW_NUMBER() OVER (
                  PARTITION BY u.id
                  ORDER BY s.last_active_at DESC, s.login_at DESC
                ) AS rn
         FROM dbo.user_sessions s
         JOIN dbo.users u ON u.id = s.user_id
         WHERE s.store_id = ?
           AND s.role = N'Cashier'
           AND u.role = N'Cashier'
           AND u.status = N'ACTIVE'
           AND s.logout_at IS NULL
           AND s.last_active_at >= DATEADD(MINUTE, -?, SYSUTCDATETIME())
       )
       SELECT session_id, user_id, username, full_name, phone, email, role,
              store_id, client_platform, login_at, last_active_at
       FROM ranked
       WHERE rn = 1
       ORDER BY login_at ASC, user_id ASC
       OFFSET ? ROWS FETCH NEXT ? ROWS ONLY`,
      storeId,
      windowMinutes,
      pagination.offset,
      pagination.size
    );

    return {
      items: rows.map((row) => ({
        userId: row.user_id,
        username: row.username,
        fullName: row.full_name,
        role: row.role,
        phone: row.phone ?? null,
        email: row.email,
        storeId: row.store_id,
        sessionId: row.session_id,
        clientPlatform: row.client_platform,
        loginAt: toIso(row.login_at),
        lastActiveAt: toIso(row.last_active_at),
      })),
      total,
    };
  },
};
