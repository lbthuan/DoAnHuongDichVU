/**
 * Identity Service v1 — Quản lý chi nhánh (M4, QT-02).
 *   - GET    /api/v1/stores       (Admin: mọi chi nhánh; Manager/Staff: chi nhánh được phân công)
 *   - POST   /api/v1/stores       (chỉ Admin hệ thống)
 *   - PUT    /api/v1/stores/:id   (chỉ Admin hệ thống)
 *   - DELETE /api/v1/stores/:id   (chỉ Admin hệ thống; chặn chi nhánh chính và chi nhánh còn dữ liệu)
 *
 * Quyết định (Bạn B, 2026-12-15): chỉ dùng các cột đang có của bảng `branches`
 * (id, name, address, is_main_branch); chặn xoá khi còn dữ liệu liên quan; không cho xoá chi nhánh chính.
 */
import { readJsonBody } from '../http/respond.mjs';
import { canAccessBranch, isSystemAdmin } from '../middleware/auth.mjs';
import { badRequest, conflict, forbidden, hasFields, notFound } from '../utils/errors.mjs';
import { newId } from '../utils/ids.mjs';
import { callInternalService } from './httpClient.mjs';
import { isDedicatedOwnerDb } from './crossServiceLookup.mjs';

const asText = (v) => (typeof v === 'string' ? v.trim() : '');
const asBool = (v) => v === true || v === 1 || v === 'true' || v === '1';
const asNumber = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export const mapStore = (row) => ({
  id: row.id,
  storeId: row.id,
  name: row.name,
  address: row.address,
  phone: row.phone ?? null,
  lat: row.lat ?? null,
  lng: row.lng ?? null,
  isMainBranch: !!row.is_main_branch,
});

/** Các bảng có dữ liệu tham chiếu tới chi nhánh — dùng để chặn xoá. */
export const STORE_RELATED_QUERIES = [
  ['inventory', 'SELECT COUNT(*) AS total FROM inventory WHERE branch_id = ?'],
  ['orders', 'SELECT COUNT(*) AS total FROM orders WHERE branch_id = ?'],
  ['stock_transfers', 'SELECT COUNT(*) AS total FROM stock_transfers WHERE from_branch_id = ? OR to_branch_id = ?'],
  ['inventory_lots', 'SELECT COUNT(*) AS total FROM inventory_lots WHERE branch_id = ?'],
  ['purchase_drafts', 'SELECT COUNT(*) AS total FROM purchase_drafts WHERE branch_id = ?'],
  ['staff', 'SELECT COUNT(*) AS total FROM staff WHERE branch_id = ?'],
  ['staff_branch_assignments', 'SELECT COUNT(*) AS total FROM staff_branch_assignments WHERE branch_id = ?'],
  ['accounts', 'SELECT COUNT(*) AS total FROM accounts WHERE branch_id = ?'],
  ['expired_disposals', 'SELECT COUNT(*) AS total FROM expired_disposals WHERE branch_id = ?'],
  ['expired_disposal_drafts', 'SELECT COUNT(*) AS total FROM expired_disposal_drafts WHERE branch_id = ?'],
];

export const requireSystemAdmin = (auth) => {
  if (!isSystemAdmin(auth)) {
    throw forbidden('Chỉ Admin hệ thống được quản lý chi nhánh.');
  }
};

export const validateStoreInput = (body = {}) => {
  const name = asText(body.name);
  const address = asText(body.address);
  const phone = asText(body.phone);
  const lat = asNumber(body.lat);
  const lng = asNumber(body.lng);
  const fields = {};

  if (!name) fields.name = 'Tên chi nhánh không được để trống.';
  else if (name.length > 100) fields.name = 'Tên chi nhánh tối đa 100 ký tự.';
  if (!address) fields.address = 'Địa chỉ không được để trống.';
  else if (address.length > 200) fields.address = 'Địa chỉ tối đa 200 ký tự.';
  if (phone && phone.length > 20) fields.phone = 'Số điện thoại tối đa 20 ký tự.';

  if (hasFields(fields)) {
    throw badRequest('Thông tin chi nhánh không hợp lệ.', fields);
  }

  return { name, address, phone, lat, lng, isMainBranch: asBool(body.isMainBranch) };
};

const findStoreRow = async (db, id) => {
  const storeId = asText(id);
  if (!storeId) throw badRequest('Thiếu mã chi nhánh.');
  const row = await db.get('SELECT * FROM branches WHERE id = ?', storeId);
  if (!row) throw notFound('Không tìm thấy chi nhánh.');
  return row;
};

const assertNameUnique = async (db, name, exceptId = null) => {
  const row = await db.get(
    'SELECT id FROM branches WHERE LOWER(name) = LOWER(?)',
    name
  );
  if (row && row.id !== exceptId) {
    throw conflict('STORE_NAME_EXISTS', `Chi nhánh "${name}" đã tồn tại.`);
  }
};

export const countStoreRelatedData = async (db, id) => {
  if (isDedicatedOwnerDb(db, 'identity')) {
    const localQueries = [
      'SELECT COUNT(*) AS total FROM staff WHERE branch_id = ?',
      'SELECT COUNT(*) AS total FROM staff_branch_assignments WHERE branch_id = ?',
      'SELECT COUNT(*) AS total FROM accounts WHERE branch_id = ?',
    ];
    let total = 0;
    for (const sql of localQueries) {
      const row = await db.get(sql, id);
      total += Number(row?.total ?? 0);
    }
    const qs = `?storeId=${encodeURIComponent(id)}`;
    const [invUsage, ordUsage] = await Promise.all([
      callInternalService({ service: 'inventory', method: 'GET', path: `/internal/inventories/store-usage${qs}`, caller: 'identity-service' }),
      callInternalService({ service: 'order', method: 'GET', path: `/internal/orders/store-usage${qs}`, caller: 'identity-service' }),
    ]);
    return total + Number(invUsage?.count ?? 0) + Number(ordUsage?.count ?? 0);
  }
  let total = 0;
  for (const [, sql] of STORE_RELATED_QUERIES) {
    const params = sql.includes('to_branch_id') ? [id, id] : [id];
    const row = await db.get(sql, ...params);
    total += Number(row?.total ?? 0);
  }
  return total;
};

export const listStores = async (db, auth, query = {}) => {
  const isAdmin = isSystemAdmin(auth);
  const assigned = auth.branchIds?.length
    ? auth.branchIds
    : auth.branchId
      ? [auth.branchId]
      : [];

  // ?all=true: danh sách chi nhánh để chọn đích chuyển kho. Chỉ trả tên/địa chỉ/mã
  // chi nhánh, không có dữ liệu nhạy cảm.
  const wantAll = query.all === true || query.all === 'true' || query.all === '1';
  if (wantAll || isAdmin) {
    const rows = await db.all('SELECT * FROM branches ORDER BY is_main_branch DESC, name');
    return { data: rows.map(mapStore), meta: { total: rows.length } };
  }

  if (assigned.length === 0) {
    throw forbidden('Tài khoản chưa được phân công chi nhánh.');
  }

  const page = query.page !== undefined ? Number.parseInt(query.page, 10) : null;
  const size = query.size !== undefined ? Number.parseInt(query.size, 10) : null;
  const usePaging = Number.isInteger(page) && page > 0 && Number.isInteger(size) && size > 0;

  const whereParts = [];
  const params = [];
  if (!isAdmin) {
    whereParts.push(`id IN (${assigned.map(() => '?').join(', ')})`);
    params.push(...assigned);
  }
  const whereSql = whereParts.length ? `WHERE ${whereParts.join(' AND ')}` : '';

  const countRow = await db.get(`SELECT COUNT(*) AS total FROM branches ${whereSql}`, ...params);
  const total = Number(countRow?.total ?? 0);

  let sql = `SELECT * FROM branches ${whereSql} ORDER BY is_main_branch DESC, name`;
  const pagingParams = [...params];
  if (usePaging) {
    const offset = (page - 1) * size;
    sql += ' OFFSET ? ROWS FETCH NEXT ? ROWS ONLY';
    pagingParams.push(offset, Math.min(size, 100));
  }
  const rows = await db.all(sql, ...pagingParams);

  const meta = { total };
  if (usePaging) {
    meta.page = page;
    meta.size = size;
    meta.totalPages = Math.max(1, Math.ceil(total / size));
  }
  return { data: rows.map(mapStore), meta };
};

/** Chi tiết một chi nhánh: Admin xem mọi chi nhánh; Manager/Staff chỉ chi nhánh được phân công. */
export const getStoreById = async (db, auth, id) => {
  const row = await findStoreRow(db, id);
  if (!isSystemAdmin(auth) && !canAccessBranch(auth, row.id)) {
    throw forbidden('Bạn chỉ xem được chi nhánh của mình.');
  }
  return { data: mapStore(row) };
};

export const createStore = async (db, auth, body = {}) => {
  requireSystemAdmin(auth);
  const input = validateStoreInput(body);
  await assertNameUnique(db, input.name);

  const id = newId('b');
  if (input.isMainBranch) {
    await db.run('UPDATE branches SET is_main_branch = 0 WHERE is_main_branch = 1');
  }
  await db.run(
    'INSERT INTO branches (id, name, address, phone, lat, lng, is_main_branch) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id,
    input.name,
    input.address,
    input.phone || null,
    input.lat,
    input.lng,
    input.isMainBranch ? 1 : 0
  );
  const row = await findStoreRow(db, id);
  return { data: mapStore(row), status: 201 };
};

export const updateStore = async (db, auth, id, body = {}) => {
  requireSystemAdmin(auth);
  const current = await findStoreRow(db, id);
  const input = validateStoreInput(body);
  await assertNameUnique(db, input.name, current.id);

  if (!!current.is_main_branch && !input.isMainBranch) {
    throw conflict(
      'MAIN_BRANCH_PROTECTED',
      'Không thể bỏ đánh dấu chi nhánh chính. Hãy đặt chi nhánh khác làm chi nhánh chính.'
    );
  }
  if (input.isMainBranch && !current.is_main_branch) {
    await db.run('UPDATE branches SET is_main_branch = 0 WHERE id <> ?', current.id);
  }

  await db.run(
    'UPDATE branches SET name = ?, address = ?, phone = ?, lat = ?, lng = ?, is_main_branch = ? WHERE id = ?',
    input.name,
    input.address,
    input.phone || null,
    input.lat,
    input.lng,
    input.isMainBranch ? 1 : 0,
    current.id
  );
  const row = await findStoreRow(db, current.id);
  return { data: mapStore(row) };
};

export const deleteStore = async (db, auth, id) => {
  requireSystemAdmin(auth);
  const current = await findStoreRow(db, id);

  if (current.is_main_branch) {
    throw conflict('MAIN_BRANCH_PROTECTED', 'Không thể xoá chi nhánh chính.');
  }

  const related = await countStoreRelatedData(db, current.id);
  if (related > 0) {
    throw conflict(
      'STORE_HAS_DATA',
      'Chi nhánh còn dữ liệu liên quan (đơn hàng, tồn kho, nhân viên...), không thể xoá.'
    );
  }

  await db.run('DELETE FROM branches WHERE id = ?', current.id);
  return { data: { id: current.id, deleted: true } };
};

/** GET /internal/stores — trả danh sách chi nhánh cơ bản cho Report / Order / Inventory Service. */
export const listInternalStores = async (db) => {
  const rows = await db.all(
    'SELECT id, name, address, phone, lat, lng, is_main_branch FROM branches ORDER BY is_main_branch DESC, name'
  );
  return {
    data: rows.map((row) => ({
      storeId: row.id,
      id: row.id,
      name: row.name,
      address: row.address ?? '',
      phone: row.phone ?? null,
      lat: row.lat ?? null,
      lng: row.lng ?? null,
      isMainBranch: !!row.is_main_branch,
    })),
  };
};

export const registerStoresV1Routes = (router) => {
  // GET /api/v1/stores (?all=true: tất cả chi nhánh cho bộ chọn đích chuyển kho)
  router.get(
    '/api/v1/stores',
    async ({ db, auth, query }) => listStores(db, auth, {
      all: query.all,
      page: query.page,
      size: query.size,
    }),
    { permission: null }
  );

  // POST /api/v1/stores
  router.post(
    '/api/v1/stores',
    async ({ db, auth, req }) => createStore(db, auth, await readJsonBody(req)),
    { permission: null }
  );

  // GET /api/v1/stores/:storeId
  router.get(
    '/api/v1/stores/:storeId',
    async ({ db, auth, params }) => getStoreById(db, auth, params.storeId),
    { permission: null }
  );

  // PUT /api/v1/stores/:id
  router.put(
    '/api/v1/stores/:id',
    async ({ db, auth, req, params }) =>
      updateStore(db, auth, params.id, await readJsonBody(req)),
    { permission: null }
  );

  // DELETE /api/v1/stores/:id
  router.delete(
    '/api/v1/stores/:id',
    async ({ db, auth, params }) => deleteStore(db, auth, params.id),
    { permission: null }
  );

  // INTERNAL: GET /internal/stores
  router.get(
    '/internal/stores',
    async ({ db }) => listInternalStores(db),
    { internal: true }
  );
};
