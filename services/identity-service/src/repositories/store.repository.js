import { getDatabase } from '../db/connection.js';

const mapStoreRow = (row) => {
  if (!row) return null;
  return {
    storeId: row.id,
    name: row.name,
    address: row.address,
    phone: row.phone ?? null,
    lat: row.lat !== null && row.lat !== undefined ? Number(row.lat) : null,
    lng: row.lng !== null && row.lng !== undefined ? Number(row.lng) : null,
    status: row.status,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
  };
};

export const storeRepository = {
  async findAll(filters = {}, pagination = { offset: 0, size: 20 }, db = getDatabase()) {
    const conditions = [];
    const params = [];

    const search = (filters.keyword || filters.name || '').trim();
    if (search) {
      conditions.push('(LOWER(name) LIKE LOWER(?) OR LOWER(address) LIKE LOWER(?))');
      const pattern = `%${search}%`;
      params.push(pattern, pattern);
    }

    if (filters.status && filters.status !== 'ALL') {
      conditions.push('status = ?');
      params.push(filters.status);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRow = await db.get(
      `SELECT COUNT(*) AS total FROM dbo.stores ${whereSql}`,
      ...params
    );
    const total = Number(countRow?.total ?? 0);

    const rows = await db.all(
      `SELECT id, name, address, phone, lat, lng, status, created_at, updated_at
       FROM dbo.stores
       ${whereSql}
       ORDER BY created_at ASC, id ASC
       OFFSET ? ROWS FETCH NEXT ? ROWS ONLY`,
      ...params,
      pagination.offset,
      pagination.size
    );

    return {
      items: rows.map(mapStoreRow),
      total,
    };
  },

  async findAllActiveBrief(db = getDatabase()) {
    const rows = await db.all(
      `SELECT id, name, address, phone, lat, lng, status
       FROM dbo.stores
       WHERE status = N'ACTIVE'
       ORDER BY created_at ASC, id ASC`
    );
    return rows.map(mapStoreRow);
  },

  async findById(storeId, db = getDatabase()) {
    const row = await db.get(
      `SELECT id, name, address, phone, lat, lng, status, created_at, updated_at
       FROM dbo.stores
       WHERE id = ?`,
      storeId
    );
    return mapStoreRow(row);
  },

  async create({ id, name, address, phone = null, lat = null, lng = null, status = 'ACTIVE' }, db = getDatabase()) {
    await db.run(
      `INSERT INTO dbo.stores (id, name, address, phone, lat, lng, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, SYSUTCDATETIME(), SYSUTCDATETIME())`,
      id,
      name,
      address,
      phone,
      lat,
      lng,
      status
    );
    return this.findById(id, db);
  },

  async update(storeId, patch = {}, db = getDatabase()) {
    const sets = [];
    const params = [];

    if ('name' in patch) {
      sets.push('name = ?');
      params.push(patch.name);
    }
    if ('address' in patch) {
      sets.push('address = ?');
      params.push(patch.address);
    }
    if ('phone' in patch) {
      sets.push('phone = ?');
      params.push(patch.phone);
    }
    if ('lat' in patch) {
      sets.push('lat = ?');
      params.push(patch.lat);
    }
    if ('lng' in patch) {
      sets.push('lng = ?');
      params.push(patch.lng);
    }
    if ('status' in patch) {
      sets.push('status = ?');
      params.push(patch.status);
    }

    if (sets.length === 0) {
      return this.findById(storeId, db);
    }

    sets.push('updated_at = SYSUTCDATETIME()');

    await db.run(
      `UPDATE dbo.stores SET ${sets.join(', ')} WHERE id = ?`,
      ...params,
      storeId
    );

    return this.findById(storeId, db);
  },

  async countActiveUsersByStore(storeId, db = getDatabase()) {
    const row = await db.get(
      `SELECT COUNT(*) AS total
       FROM dbo.users
       WHERE store_id = ? AND status = N'ACTIVE'`,
      storeId
    );
    return Number(row?.total ?? 0);
  },

  async deactivate(storeId, db = getDatabase()) {
    await db.run(
      `UPDATE dbo.stores
       SET status = N'INACTIVE', updated_at = SYSUTCDATETIME()
       WHERE id = ?`,
      storeId
    );
    return this.findById(storeId, db);
  },
};
