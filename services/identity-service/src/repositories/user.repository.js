import { getDatabase } from '../db/connection.js';

const mapUserRow = (row) => {
  if (!row) return null;
  return {
    userId: row.id,
    username: row.username,
    email: row.email,
    fullName: row.full_name,
    phone: row.phone ?? null,
    role: row.role,
    storeId: row.store_id ?? null,
    storeName: row.store_name ?? null,
    status: row.status,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
  };
};

export const userRepository = {
  async findByIdentifierWithPassword(identifier, db = getDatabase()) {
    const row = await db.get(
      `SELECT u.id, u.username, u.email, u.password_hash, u.full_name, u.phone,
              u.role, u.store_id, u.status, u.created_at, u.updated_at,
              s.name AS store_name
       FROM dbo.users u
       LEFT JOIN dbo.stores s ON s.id = u.store_id
       WHERE LOWER(u.username) = LOWER(?) OR LOWER(u.email) = LOWER(?)`,
      identifier,
      identifier
    );
    if (!row) return null;
    return {
      ...mapUserRow(row),
      passwordHash: row.password_hash,
    };
  },

  async findById(userId, db = getDatabase()) {
    const row = await db.get(
      `SELECT u.id, u.username, u.email, u.full_name, u.phone,
              u.role, u.store_id, u.status, u.created_at, u.updated_at,
              s.name AS store_name
       FROM dbo.users u
       LEFT JOIN dbo.stores s ON s.id = u.store_id
       WHERE u.id = ?`,
      userId
    );
    return mapUserRow(row);
  },

  async existsByEmail(email, excludeUserId = null, db = getDatabase()) {
    const row = excludeUserId
      ? await db.get(
          `SELECT 1 AS found FROM dbo.users WHERE LOWER(email) = LOWER(?) AND id <> ?`,
          email,
          excludeUserId
        )
      : await db.get(
          `SELECT 1 AS found FROM dbo.users WHERE LOWER(email) = LOWER(?)`,
          email
        );
    return Boolean(row?.found);
  },

  async existsByUsername(username, excludeUserId = null, db = getDatabase()) {
    const row = excludeUserId
      ? await db.get(
          `SELECT 1 AS found FROM dbo.users WHERE LOWER(username) = LOWER(?) AND id <> ?`,
          username,
          excludeUserId
        )
      : await db.get(
          `SELECT 1 AS found FROM dbo.users WHERE LOWER(username) = LOWER(?)`,
          username
        );
    return Boolean(row?.found);
  },

  async findAll(filters = {}, pagination = { offset: 0, size: 20 }, db = getDatabase()) {
    const conditions = [];
    const params = [];

    if (filters.role) {
      conditions.push('u.role = ?');
      params.push(filters.role);
    }
    if (filters.storeId) {
      conditions.push('u.store_id = ?');
      params.push(filters.storeId);
    }
    if (filters.status && filters.status !== 'ALL') {
      conditions.push('u.status = ?');
      params.push(filters.status);
    }
    const keyword = (filters.keyword || '').trim();
    if (keyword) {
      conditions.push(
        '(LOWER(u.full_name) LIKE LOWER(?) OR LOWER(u.email) LIKE LOWER(?) OR LOWER(u.username) LIKE LOWER(?) OR u.phone LIKE ?)'
      );
      const pattern = `%${keyword}%`;
      params.push(pattern, pattern, pattern, pattern);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRow = await db.get(
      `SELECT COUNT(*) AS total FROM dbo.users u ${whereSql}`,
      ...params
    );
    const total = Number(countRow?.total ?? 0);

    const rows = await db.all(
      `SELECT u.id, u.username, u.email, u.full_name, u.phone,
              u.role, u.store_id, u.status, u.created_at, u.updated_at,
              s.name AS store_name
       FROM dbo.users u
       LEFT JOIN dbo.stores s ON s.id = u.store_id
       ${whereSql}
       ORDER BY u.created_at ASC, u.id ASC
       OFFSET ? ROWS FETCH NEXT ? ROWS ONLY`,
      ...params,
      pagination.offset,
      pagination.size
    );

    return {
      items: rows.map(mapUserRow),
      total,
    };
  },

  async create(
    { id, username, email, passwordHash, fullName, phone = null, role, storeId = null, status = 'ACTIVE' },
    db = getDatabase()
  ) {
    await db.run(
      `INSERT INTO dbo.users
         (id, username, email, password_hash, full_name, phone, role, store_id, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, SYSUTCDATETIME(), SYSUTCDATETIME())`,
      id,
      username,
      email,
      passwordHash,
      fullName,
      phone,
      role,
      storeId,
      status
    );
    return this.findById(id, db);
  },

  async update(userId, patch = {}, db = getDatabase()) {
    const sets = [];
    const params = [];

    if ('username' in patch) {
      sets.push('username = ?');
      params.push(patch.username);
    }
    if ('email' in patch) {
      sets.push('email = ?');
      params.push(patch.email);
    }
    if ('passwordHash' in patch) {
      sets.push('password_hash = ?');
      params.push(patch.passwordHash);
    }
    if ('fullName' in patch) {
      sets.push('full_name = ?');
      params.push(patch.fullName);
    }
    if ('phone' in patch) {
      sets.push('phone = ?');
      params.push(patch.phone);
    }
    if ('role' in patch) {
      sets.push('role = ?');
      params.push(patch.role);
    }
    if ('storeId' in patch) {
      sets.push('store_id = ?');
      params.push(patch.storeId);
    }
    if ('status' in patch) {
      sets.push('status = ?');
      params.push(patch.status);
    }

    if (sets.length === 0) {
      return this.findById(userId, db);
    }

    sets.push('updated_at = SYSUTCDATETIME()');

    await db.run(
      `UPDATE dbo.users SET ${sets.join(', ')} WHERE id = ?`,
      ...params,
      userId
    );
    return this.findById(userId, db);
  },

  async deactivate(userId, db = getDatabase()) {
    await db.run(
      `UPDATE dbo.users
       SET status = N'INACTIVE', updated_at = SYSUTCDATETIME()
       WHERE id = ?`,
      userId
    );
    return this.findById(userId, db);
  },

  async findStaffByStore(storeId, filters = {}, pagination = { offset: 0, size: 20 }, db = getDatabase()) {
    const conditions = ['u.store_id = ?', "u.role IN (N'Manager', N'Cashier')"];
    const params = [storeId];

    if (filters.role) {
      conditions.push('u.role = ?');
      params.push(filters.role);
    }
    if (filters.status && filters.status !== 'ALL') {
      conditions.push('u.status = ?');
      params.push(filters.status);
    }
    const keyword = (filters.keyword || '').trim();
    if (keyword) {
      conditions.push(
        '(LOWER(u.full_name) LIKE LOWER(?) OR LOWER(u.email) LIKE LOWER(?) OR u.phone LIKE ?)'
      );
      const pattern = `%${keyword}%`;
      params.push(pattern, pattern, pattern);
    }

    const whereSql = `WHERE ${conditions.join(' AND ')}`;

    const countRow = await db.get(
      `SELECT COUNT(*) AS total FROM dbo.users u ${whereSql}`,
      ...params
    );
    const total = Number(countRow?.total ?? 0);

    const rows = await db.all(
      `SELECT u.id, u.username, u.email, u.full_name, u.phone,
              u.role, u.store_id, u.status, u.created_at, u.updated_at,
              s.name AS store_name
       FROM dbo.users u
       LEFT JOIN dbo.stores s ON s.id = u.store_id
       ${whereSql}
       ORDER BY CASE WHEN u.role = N'Manager' THEN 0 ELSE 1 END, u.full_name ASC, u.id ASC
       OFFSET ? ROWS FETCH NEXT ? ROWS ONLY`,
      ...params,
      pagination.offset,
      pagination.size
    );

    return {
      items: rows.map(mapUserRow),
      total,
    };
  },
};
