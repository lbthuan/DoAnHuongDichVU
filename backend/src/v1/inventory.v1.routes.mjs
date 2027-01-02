/**
 * Inventory Service v1 + Internal Routes phục vụ luồng bán hàng POS:
 *   - GET  /api/v1/inventories             (xem tồn kho chi nhánh tại quầy POS)
 *   - POST /internal/inventories/deduct    (FR-IV-06a, BR-IV-01: trừ kho đồng bộ chống âm, Idempotency-Key)
 *   - POST /internal/inventories/restock   (FR-IV-06b, UC-05b: hoàn kho đồng bộ khi hủy đơn, Idempotency-Key)
 *
 * Bổ sung v1 cho nghiệp vụ kho còn legacy-only (GĐ4, 2026-12-18):
 *   - POST /api/v1/inventories/transfers/:id/report-shortage | /cancel
 *   - GET  /api/v1/inventories/expiry-lots
 *   - GET/POST /api/v1/inventories/expired-disposals, GET .../:id/evidence
 *   - GET/PUT/DELETE /api/v1/inventories/expired-disposal-drafts
 *   - GET/PUT/DELETE /api/v1/inventories/purchase-drafts
 *
 * Toàn bộ API kho dùng /api/v1/inventories/*.
 */
import { withTransaction } from '../db/connection.mjs';
import { readJsonBody } from '../http/respond.mjs';
import { canAccessBranch, effectiveBranchId, hasPermission, isSystemAdmin } from '../middleware/auth.mjs';
import { AppError, badRequest, forbidden, notFound } from '../utils/errors.mjs';
import { executeIdempotent, requireIdempotencyKey } from './idempotency.mjs';
import {
  fetchInternalProductsMap,
  fetchInternalStoresMap,
  isSeparatedSoaDb,
} from './crossServiceLookup.mjs';
import * as transfersService from '../services/transfers.service.mjs';
import * as auditsService from '../services/audits.service.mjs';
import * as inventoryService from '../services/inventory.service.mjs';
import * as expiredDisposalsService from '../services/expiredDisposals.service.mjs';
import * as purchaseDraftsService from '../services/purchaseDrafts.service.mjs';

const MAX_IMPORT_BODY_BYTES = 15 * 1024 * 1024;
const MAX_DISPOSAL_BODY_BYTES = 75 * 1024 * 1024;
const MAX_PURCHASE_DRAFT_BODY_BYTES = 15 * 1024 * 1024;

const asText = (v) => (typeof v === 'string' ? v.trim() : '');
const clampPage = (v) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 1 ? n : 1;
};
const clampSize = (v, fallback = 50) => {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, 100);
};

/** Cảnh báo tồn thấp (M13): Manager chỉ xem được chi nhánh mình, Admin xem mọi chi nhánh. */
export const resolveAlertStoreId = (auth, requestedStore) =>
  effectiveBranchId(auth, asText(requestedStore) || null);

export const mapAlertRow = (row) => {
  const quantity = Number(row.quantity ?? 0);
  const minQuantity = Number(row.min_threshold ?? 0);
  return {
    inventoryId: row.id,
    storeId: row.branch_id,
    storeName: row.store_name ?? null,
    productId: row.sku,
    sku: row.sku,
    name: row.name,
    category: row.category,
    unit: row.unit,
    barcode: row.barcode ?? null,
    quantity,
    minQuantity,
    shortageQuantity: Math.max(minQuantity - quantity, 0),
    updatedAt: row.updated_at,
  };
};

export const listInventoryAlerts = async (db, auth, query = {}) => {
  const storeId = resolveAlertStoreId(auth, asText(query.storeId) || asText(query.branchId));
  const page = clampPage(query.page);
  const size = clampSize(query.size, 50);

  if (isSeparatedSoaDb(db, 'StoreCatalogDB')) {
    const [invRows, productsMap, storesMap] = await Promise.all([
      storeId
        ? db.all('SELECT id, branch_id, sku, quantity, updated_at FROM inventory WHERE branch_id = ?', storeId)
        : db.all('SELECT id, branch_id, sku, quantity, updated_at FROM inventory'),
      fetchInternalProductsMap(),
      fetchInternalStoresMap(),
    ]);

    const alerts = invRows
      .map((row) => {
        const p = productsMap.get(row.sku);
        if (!p) return null;
        if (Number(row.quantity ?? 0) > Number(p.minThreshold ?? 0)) return null;
        return {
          ...row,
          store_name: storesMap.get(row.branch_id)?.name ?? null,
          name: p.name,
          category: p.category,
          unit: p.unit,
          barcode: p.barcode ?? null,
          min_threshold: p.minThreshold,
        };
      })
      .filter(Boolean)
      .sort(
        (a, b) =>
          (Number(b.min_threshold) - Number(b.quantity)) -
            (Number(a.min_threshold) - Number(a.quantity)) ||
          String(a.sku).localeCompare(String(b.sku))
      );

    const total = alerts.length;
    const slice = alerts.slice((page - 1) * size, (page - 1) * size + size);
    return { data: slice.map(mapAlertRow), meta: { page, size, total } };
  }

  const where = ['i.quantity <= p.min_threshold'];
  const params = [];
  if (storeId) {
    where.push('i.branch_id = ?');
    params.push(storeId);
  }
  const clause = `WHERE ${where.join(' AND ')}`;

  const countRow = await db.get(
    `SELECT COUNT(*) AS total
     FROM inventory i
     JOIN products p ON p.sku = i.sku
     ${clause}`,
    ...params
  );
  const total = countRow?.total ?? 0;

  const rows = await db.all(
    `SELECT i.id, i.branch_id, b.name AS store_name, i.sku, i.quantity, i.updated_at,
            p.name, p.category, p.unit, p.barcode, p.min_threshold
     FROM inventory i
     JOIN products p ON p.sku = i.sku
     LEFT JOIN branches b ON b.id = i.branch_id
     ${clause}
     ORDER BY (p.min_threshold - i.quantity) DESC, i.sku
     OFFSET ${(page - 1) * size} ROWS FETCH NEXT ${size} ROWS ONLY`,
    ...params
  );

  return { data: rows.map(mapAlertRow), meta: { page, size, total } };
};

/** Danh sách phiếu nhập (type IMPORT) — bọc transfers.service.list. */
export const listImportsV1 = (db, auth, query = {}) =>
  transfersService.list(db, auth, {
    ...query,
    type: 'IMPORT',
    branchId: asText(query.storeId) || asText(query.branchId) || undefined,
  });

/** Chi tiết phiếu nhập — chỉ trả phiếu IMPORT; phiếu chuyển kho → 404. */
export const getImportV1 = async (db, auth, importId) => {
  const note = await transfersService.getById(db, auth, importId);
  if (note.data.type !== 'IMPORT') {
    throw notFound('Không tìm thấy phiếu nhập.');
  }
  return note;
};

/**
 * Xác nhận phiếu nhập đã nhận hàng. Luồng hiện tại tạo phiếu IMPORT ở trạng thái
 * RECEIVED ngay khi lưu (đã cộng tồn kho), nên thao tác này idempotent: không
 * cộng tồn lần hai; phiếu không phải RECEIVED → 409.
 */
export const confirmImportV1 = async (db, auth, importId) => {
  const note = await getImportV1(db, auth, importId);
  if (!canAccessBranch(auth, note.data.toBranchId)) {
    throw forbidden('Bạn chỉ xác nhận được phiếu nhập của chi nhánh mình.');
  }
  if (note.data.status !== 'RECEIVED') {
    throw new AppError(409, 'IMPORT_NOT_RECEIVED', 'Phiếu nhập chưa ở trạng thái đã nhận hàng.');
  }
  return { data: note.data, message: 'Phiếu nhập đã được xác nhận.' };
};

export const registerInventoryV1Routes = (router) => {
  // 1. GET /api/v1/inventories (FR-IV-01)
  router.get(
    '/api/v1/inventories',
    async ({ db, req, auth, query }) => {
      const headerStoreId = asText(req.headers['x-store-id']);
      const requestedStore = asText(query.storeId) || asText(query.branchId);
      let storeId = requestedStore || headerStoreId || auth.branchId;

      if (!isSystemAdmin(auth)) {
        const assigned = auth.branchIds?.length
          ? auth.branchIds
          : auth.branchId
            ? [auth.branchId]
            : [];
        if (requestedStore && requestedStore.toUpperCase() !== 'ALL' && !assigned.includes(requestedStore)) {
          throw forbidden('Bạn không có quyền truy cập tồn kho của chi nhánh khác.');
        }
        storeId =
          requestedStore && requestedStore.toUpperCase() !== 'ALL'
            ? requestedStore
            : auth.branchId;
      } else if (storeId && storeId.toUpperCase() === 'ALL') {
        storeId = null;
      }

      const page = clampPage(query.page);
      const size = clampSize(query.size, 50);
      const keyword = asText(query.keyword);
      const lowStockOnly = query.lowStockOnly === 'true' || query.lowStockOnly === '1';

      if (isSeparatedSoaDb(db, 'StoreCatalogDB')) {
        const [invRows, productsMap] = await Promise.all([
          storeId
            ? db.all(
                'SELECT id, branch_id, sku, quantity, updated_at FROM inventory WHERE branch_id = ? ORDER BY sku',
                storeId
              )
            : db.all('SELECT id, branch_id, sku, quantity, updated_at FROM inventory ORDER BY sku'),
          fetchInternalProductsMap(asText(req.headers['x-trace-id'])),
        ]);
        const kw = keyword.toLowerCase();
        const filtered = invRows
          .map((row) => {
            const p = productsMap.get(row.sku);
            if (!p) return null;
            return { row, p };
          })
          .filter(Boolean)
          .filter(({ row, p }) => {
            if (lowStockOnly && Number(row.quantity) > Number(p.minThreshold)) return false;
            if (kw) {
              const nameMatch = String(p.name ?? '').toLowerCase().includes(kw);
              const skuMatch = String(row.sku ?? '').toLowerCase().includes(kw);
              const barcodeMatch = String(p.barcode ?? '').toLowerCase().includes(kw);
              if (!nameMatch && !skuMatch && !barcodeMatch) return false;
            }
            return true;
          });

        const total = filtered.length;
        const slice = filtered.slice((page - 1) * size, (page - 1) * size + size);
        return {
          data: slice.map(({ row, p }) => ({
            inventoryId: row.id,
            storeId: row.branch_id,
            productId: row.sku,
            sku: row.sku,
            name: p.name,
            category: p.category,
            unit: p.unit,
            sellingPrice: p.price,
            barcode: p.barcode ?? null,
            quantity: row.quantity,
            minQuantity: p.minThreshold,
            isLowStock: Number(row.quantity) <= Number(p.minThreshold),
            productStatus: p.status ?? 'ACTIVE',
            updatedAt: row.updated_at,
          })),
          meta: { page, size, total },
        };
      }

      const where = [];
      const params = [];

      if (storeId) {
        where.push('i.branch_id = ?');
        params.push(storeId);
      }
      if (lowStockOnly) {
        where.push('i.quantity <= p.min_threshold');
      }
      if (keyword) {
        const like = `%${keyword}%`;
        where.push('(p.name LIKE ? OR i.sku LIKE ? OR p.barcode LIKE ?)');
        params.push(like, like, like);
      }

      const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const countRow = await db.get(
        `SELECT COUNT(*) AS total
         FROM inventory i
         JOIN products p ON p.sku = i.sku
         ${clause}`,
        ...params
      );
      const total = countRow?.total ?? 0;

      const rows = await db.all(
        `SELECT i.id, i.branch_id, i.sku, i.quantity, i.updated_at,
                p.name, p.category, p.unit, p.price, p.barcode, p.min_threshold,
                p.capacity_weight, p.appearance_description,
                latest_import.import_price AS last_import_price,
                COALESCE(p.status, N'ACTIVE') AS product_status
         FROM inventory i
         JOIN products p ON p.sku = i.sku
         OUTER APPLY (
           SELECT TOP 1 sti.import_price
           FROM stock_transfer_items sti
           JOIN stock_transfers st ON st.id = sti.transfer_id
           WHERE sti.item_id = i.id
             AND sti.import_price IS NOT NULL
             AND st.type = N'IMPORT'
             AND st.status = N'RECEIVED'
           ORDER BY st.created_at DESC, sti.id DESC, st.id DESC
         ) latest_import
         ${clause}
         ORDER BY i.sku
         OFFSET ${(page - 1) * size} ROWS FETCH NEXT ${size} ROWS ONLY`,
        ...params
      );

      // Giá bán chỉ trả cho tài khoản có quyền pricing.
      const canViewPricing = await hasPermission(db, auth, 'pricing');

      return {
        data: rows.map((row) => ({
          inventoryId: row.id,
          storeId: row.branch_id,
          productId: row.sku,
          sku: row.sku,
          name: row.name,
          category: row.category,
          unit: row.unit,
          ...(canViewPricing ? { sellingPrice: row.price } : {}),
          barcode: row.barcode ?? null,
          quantity: row.quantity,
          minQuantity: row.min_threshold,
          ...(row.last_import_price != null ? { lastImportPrice: row.last_import_price } : {}),
          ...(row.capacity_weight ? { capacityWeight: row.capacity_weight } : {}),
          ...(row.appearance_description
            ? { appearanceDescription: row.appearance_description }
            : {}),
          isLowStock: row.quantity <= row.min_threshold,
          productStatus: row.product_status,
          updatedAt: row.updated_at,
        })),
        meta: { page, size, total },
      };
    },
    { permission: null }
  );

  // 2. GET /api/v1/inventories/alerts (M13: cảnh báo tồn thấp, Manager chỉ chi nhánh mình)
  router.get(
    '/api/v1/inventories/alerts',
    async ({ db, auth, query }) => listInventoryAlerts(db, auth, query),
    { permission: 'inventory' }
  );

  // 3. GET /api/v1/inventories/transfers (M12: danh sách phiếu chuyển kho)
  router.get(
    '/api/v1/inventories/transfers',
    async ({ db, auth, query }) =>
      transfersService.list(db, auth, {
        ...query,
        branchId: asText(query.storeId) || asText(query.branchId) || undefined,
      }),
    { permission: 'inventory' }
  );

  // 4. POST /api/v1/inventories/transfers/:id/approve (M12: duyệt, trừ kho nguồn)
  router.post(
    '/api/v1/inventories/transfers/:id/approve',
    async ({ db, auth, req, params }) => {
      const idempotencyKey = requireIdempotencyKey(req);
      return executeIdempotent(
        db,
        { key: idempotencyKey, serviceName: 'InventoryService', payload: { action: 'transfer-approve', transferId: params.id } },
        () => transfersService.approve(db, auth, params.id)
      );
    },
    { permission: 'inventory' }
  );

  // 5. POST /api/v1/inventories/transfers/:id/reject (M12: từ chối kèm lý do, không trừ kho)
  router.post(
    '/api/v1/inventories/transfers/:id/reject',
    async ({ db, auth, params, req }) =>
      transfersService.reject(db, auth, params.id, await readJsonBody(req)),
    { permission: 'inventory' }
  );

  // 5b. GET /api/v1/inventories/transfers/:id (chi tiết phiếu chuyển kho)
  router.get(
    '/api/v1/inventories/transfers/:id',
    ({ db, auth, params }) => transfersService.getById(db, auth, params.id),
    { permission: 'inventory' }
  );

  // 5c. POST /api/v1/inventories/transfers/:id/receive (nhận hàng, chỉ phiếu APPROVED)
  router.post(
    '/api/v1/inventories/transfers/:id/receive',
    async ({ db, auth, req, params }) => {
      const idempotencyKey = requireIdempotencyKey(req);
      return executeIdempotent(
        db,
        { key: idempotencyKey, serviceName: 'InventoryService', payload: { action: 'transfer-receive', transferId: params.id } },
        () => transfersService.receive(db, auth, params.id)
      );
    },
    { permission: 'inventory' }
  );

  // 5d. POST /api/v1/inventories/transfers (tạo phiếu chuyển kho, luôn PENDING)
  router.post(
    '/api/v1/inventories/transfers',
    async ({ db, auth, req }) =>
      transfersService.createTransferV1(db, auth, await readJsonBody(req)),
    { permission: 'inventory' }
  );

  // 5e. GET /api/v1/inventories/imports (danh sách phiếu nhập, chỉ type IMPORT)
  router.get(
    '/api/v1/inventories/imports',
    async ({ db, auth, query }) => listImportsV1(db, auth, query),
    { permission: 'import' }
  );

  // 5f. GET /api/v1/inventories/imports/:id (chi tiết phiếu nhập)
  router.get(
    '/api/v1/inventories/imports/:id',
    async ({ db, auth, params }) => getImportV1(db, auth, params.id),
    { permission: 'import' }
  );

  // 5f-bis. PATCH /api/v1/inventories/imports/:id (sửa phiếu nhập đã nhận hàng)
  router.patch(
    '/api/v1/inventories/imports/:id',
    async ({ db, auth, params, req }) =>
      inventoryService.updatePurchaseReceipt(
        db,
        auth,
        params.id,
        await readJsonBody(req, MAX_IMPORT_BODY_BYTES)
      ),
    { permission: 'import' }
  );

  // 5g. POST /api/v1/inventories/imports (tạo phiếu nhập PENDING, chưa cộng tồn kho)
  router.post(
    '/api/v1/inventories/imports',
    async ({ db, auth, req }) => {
      const idempotencyKey = requireIdempotencyKey(req);
      const body = await readJsonBody(req, MAX_IMPORT_BODY_BYTES);
      return executeIdempotent(
        db,
        { key: idempotencyKey, serviceName: 'InventoryService', payload: { action: 'import-create', body } },
        () => transfersService.createImportV1(db, auth, body)
      );
    },
    { permission: 'import' }
  );

  // 5h. POST /api/v1/inventories/imports/:id/confirm (xác nhận phiếu nhập, idempotent)
  router.post(
    '/api/v1/inventories/imports/:id/confirm',
    async ({ db, auth, req, params }) => {
      const idempotencyKey = requireIdempotencyKey(req);
      return executeIdempotent(
        db,
        { key: idempotencyKey, serviceName: 'InventoryService', payload: { action: 'import-confirm', importId: params.id } },
        () => transfersService.confirmImportV1(db, auth, params.id)
      );
    },
    { permission: 'import' }
  );

  // 5i. POST /api/v1/inventories/transfers/:id/report-shortage (báo thiếu khi nhận)
  router.post(
    '/api/v1/inventories/transfers/:id/report-shortage',
    async ({ db, auth, params, req }) =>
      transfersService.reportShortage(db, auth, params.id, await readJsonBody(req)),
    { permission: 'inventory' }
  );

  // 5j. POST /api/v1/inventories/transfers/:id/cancel (huỷ phiếu chưa xử lý)
  router.post(
    '/api/v1/inventories/transfers/:id/cancel',
    ({ db, auth, params }) => transfersService.cancel(db, auth, params.id),
    { permission: 'inventory' }
  );

  // 5k. GET /api/v1/inventories/expiry-lots (lô sắp hết hạn)
  router.get(
    '/api/v1/inventories/expiry-lots',
    ({ db, auth, query }) => expiredDisposalsService.expiryLots(db, auth, query),
    { permission: 'inventory' }
  );

  // 5l. GET /api/v1/inventories/expired-disposals (danh sách phiếu huỷ hàng hết hạn)
  router.get(
    '/api/v1/inventories/expired-disposals',
    ({ db, auth, query }) => expiredDisposalsService.list(db, auth, query),
    { permission: 'inventory' }
  );

  // 5m. POST /api/v1/inventories/expired-disposals (tạo phiếu huỷ hàng hết hạn)
  router.post(
    '/api/v1/inventories/expired-disposals',
    async ({ db, auth, req }) =>
      expiredDisposalsService.create(
        db,
        auth,
        await readJsonBody(req, MAX_DISPOSAL_BODY_BYTES)
      ),
    { permission: 'inventory' }
  );

  // 5n. GET /api/v1/inventories/expired-disposals/:id/evidence (chứng từ phiếu huỷ)
  router.get(
    '/api/v1/inventories/expired-disposals/:id/evidence',
    ({ db, auth, params }) => expiredDisposalsService.evidence(db, auth, params.id),
    { permission: 'inventory' }
  );

  // 5o. GET /api/v1/inventories/expired-disposal-drafts (nháp huỷ hàng hết hạn)
  router.get(
    '/api/v1/inventories/expired-disposal-drafts',
    ({ db, auth }) => expiredDisposalsService.listDrafts(db, auth),
    { permission: 'inventory' }
  );

  // 5p. PUT /api/v1/inventories/expired-disposal-drafts/:id (lưu nháp huỷ hàng)
  router.put(
    '/api/v1/inventories/expired-disposal-drafts/:id',
    async ({ db, auth, params, req }) =>
      expiredDisposalsService.saveDraft(db, auth, params.id, await readJsonBody(req)),
    { permission: 'inventory' }
  );

  // 5q. DELETE /api/v1/inventories/expired-disposal-drafts/:id (xoá nháp huỷ hàng)
  router.delete(
    '/api/v1/inventories/expired-disposal-drafts/:id',
    ({ db, auth, params }) => expiredDisposalsService.removeDraft(db, auth, params.id),
    { permission: 'inventory' }
  );

  // 5r. GET /api/v1/inventories/purchase-drafts (nháp phiếu nhập)
  router.get(
    '/api/v1/inventories/purchase-drafts',
    ({ db, auth }) => purchaseDraftsService.list(db, auth),
    { permission: 'import' }
  );

  // 5s. PUT /api/v1/inventories/purchase-drafts/:id (lưu nháp phiếu nhập)
  router.put(
    '/api/v1/inventories/purchase-drafts/:id',
    async ({ db, auth, params, req }) =>
      purchaseDraftsService.save(
        db,
        auth,
        params.id,
        await readJsonBody(req, MAX_PURCHASE_DRAFT_BODY_BYTES)
      ),
    { permission: 'import' }
  );

  // 5t. DELETE /api/v1/inventories/purchase-drafts/:id (xoá nháp phiếu nhập)
  router.delete(
    '/api/v1/inventories/purchase-drafts/:id',
    ({ db, auth, params }) => purchaseDraftsService.remove(db, auth, params.id),
    { permission: 'import' }
  );

  // 6. GET /api/v1/inventories/audits (M9: danh sách phiếu kiểm kê)
  router.get(
    '/api/v1/inventories/audits',
    async ({ db, auth, query }) => auditsService.list(db, auth, query),
    { permission: 'inventory' }
  );

  // 7. GET /api/v1/inventories/audits/:id (M9: chi tiết phiếu kiểm kê)
  router.get(
    '/api/v1/inventories/audits/:id',
    async ({ db, auth, params }) => auditsService.getById(db, auth, params.id),
    { permission: 'inventory' }
  );

  // 8. POST /api/v1/inventories/audits (M9: tạo phiếu, chụp tồn hệ thống)
  router.post(
    '/api/v1/inventories/audits',
    async ({ db, auth, req }) => auditsService.create(db, auth, await readJsonBody(req)),
    { permission: 'inventory' }
  );

  // 9. PATCH /api/v1/inventories/audits/:id (M9: nhập số đếm thực tế)
  router.patch(
    '/api/v1/inventories/audits/:id',
    async ({ db, auth, params, req }) =>
      auditsService.updateCount(db, auth, params.id, await readJsonBody(req)),
    { permission: 'inventory' }
  );

  // 10. POST /api/v1/inventories/audits/:id/close (M10: chốt phiếu, điều chỉnh tồn kho)
  router.post(
    '/api/v1/inventories/audits/:id/close',
    async ({ db, auth, params }) => auditsService.close(db, auth, params.id),
    { permission: 'inventory' }
  );

  // 11. POST /api/v1/inventories/audits/:id/cancel (M9: huỷ phiếu chưa chốt)
  router.post(
    '/api/v1/inventories/audits/:id/cancel',
    async ({ db, auth, params }) => auditsService.cancel(db, auth, params.id),
    { permission: 'inventory' }
  );

  // 12. INTERNAL: POST /internal/inventories/deduct (FR-IV-06a, BR-IV-01)
  router.post(
    '/internal/inventories/deduct',
    async ({ db, req }) => {
      const idempotencyKey = requireIdempotencyKey(req);
      const body = await readJsonBody(req);
      const storeId = asText(body.storeId);
      const orderId = asText(body.orderId);
      const items = Array.isArray(body.items) ? body.items : [];

      if (!storeId) throw badRequest('Thiếu storeId khi trừ kho.');
      if (items.length === 0) throw badRequest('Danh sách sản phẩm trừ kho không được rỗng.');

      return executeIdempotent(
        db,
        {
          key: idempotencyKey,
          serviceName: 'InventoryService',
          payload: { action: 'deduct', storeId, orderId, items },
        },
        () =>
          withTransaction(async (tx) => {
            const now = new Date();
            const deducted = [];

            for (const rawItem of items) {
              const sku = asText(rawItem.sku || rawItem.productId);
              const qty = Math.floor(Number(rawItem.quantity));
              if (!sku || !Number.isFinite(qty) || qty <= 0) {
                throw badRequest('Dòng sản phẩm trừ kho không hợp lệ.');
              }

              // Ràng buộc BR-IV-01 bắt buộc: UPDATE ... WHERE product_id = :sku AND store_id = :storeId AND quantity >= :qty
              const res = await tx.run(
                `UPDATE inventory
                 SET quantity = quantity - ?, updated_at = ?
                 WHERE branch_id = ? AND sku = ? AND quantity >= ?`,
                qty,
                now,
                storeId,
                sku,
                qty
              );

              if (res.changes === 0) {
                const current = await tx.get(
                  'SELECT quantity FROM inventory WHERE branch_id = ? AND sku = ?',
                  storeId,
                  sku
                );
                const available = current?.quantity ?? 0;
                throw new AppError(
                  409,
                  'INSUFFICIENT_STOCK',
                  `Không đủ hàng trong kho cho mã ${sku} (cần ${qty}, còn ${available}).`
                );
              }

              const updated = await tx.get(
                'SELECT quantity FROM inventory WHERE branch_id = ? AND sku = ?',
                storeId,
                sku
              );
              deducted.push({
                productId: sku,
                sku,
                deductedQuantity: qty,
                remainingQuantity: updated?.quantity ?? 0,
              });
            }

            return {
              data: {
                storeId,
                orderId: orderId || null,
                items: deducted,
                deductedAt: now.toISOString(),
              },
            };
          })
      );
    },
    { internal: true }
  );

  // INTERNAL: GET /internal/inventories/alerts/count?storeId=...
  router.get(
    '/internal/inventories/alerts/count',
    async ({ db, query }) => {
      const rawStoreId = asText(query.storeId || query.branchId);
      const storeId = rawStoreId && rawStoreId.toUpperCase() !== 'ALL' ? rawStoreId : '';
      if (isSeparatedSoaDb(db, 'StoreCatalogDB')) {
        const [invRows, productsMap] = await Promise.all([
          storeId
            ? db.all('SELECT sku, quantity FROM inventory WHERE branch_id = ?', storeId)
            : db.all('SELECT sku, quantity FROM inventory'),
          fetchInternalProductsMap(),
        ]);
        const count = invRows.filter((row) => {
          const p = productsMap.get(row.sku);
          return p && Number(row.quantity ?? 0) <= Number(p.minThreshold ?? 0);
        }).length;
        return { data: { count } };
      }
      const where = ['i.quantity <= p.min_threshold'];
      const params = [];
      if (storeId) {
        where.push('i.branch_id = ?');
        params.push(storeId);
      }
      const row = await db.get(
        `SELECT COUNT(*) AS total
         FROM inventory i
         JOIN products p ON p.sku = i.sku
         WHERE ${where.join(' AND ')}`,
        ...params
      );
      return { data: { count: Number(row?.total ?? 0) } };
    },
    { internal: true }
  );

  // INTERNAL: GET /internal/inventories/store-usage?storeId=...
  router.get(
    '/internal/inventories/store-usage',
    async ({ db, query }) => {
      const storeId = asText(query.storeId);
      if (!storeId) return { data: { count: 0 } };
      const checks = [
        ['SELECT COUNT(*) AS total FROM inventory WHERE branch_id = ?', [storeId]],
        ['SELECT COUNT(*) AS total FROM stock_transfers WHERE from_branch_id = ? OR to_branch_id = ?', [storeId, storeId]],
        ['SELECT COUNT(*) AS total FROM inventory_lots WHERE branch_id = ?', [storeId]],
        ['SELECT COUNT(*) AS total FROM purchase_drafts WHERE branch_id = ?', [storeId]],
        ['SELECT COUNT(*) AS total FROM expired_disposals WHERE branch_id = ?', [storeId]],
        ['SELECT COUNT(*) AS total FROM expired_disposal_drafts WHERE branch_id = ?', [storeId]],
        ['SELECT COUNT(*) AS total FROM stock_audits WHERE branch_id = ?', [storeId]],
      ];
      let count = 0;
      for (const [sql, params] of checks) {
        const row = await db.get(sql, ...params);
        count += Number(row?.total ?? 0);
      }
      return { data: { count } };
    },
    { internal: true }
  );

  // INTERNAL: GET /internal/inventories/product-usage?sku=...
  router.get(
    '/internal/inventories/product-usage',
    async ({ db, query }) => {
      const sku = asText(query.sku);
      if (!sku) return { data: { count: 0 } };
      const checks = [
        ['SELECT COUNT(*) AS total FROM inventory WHERE sku = ?', [sku]],
        [
          `SELECT COUNT(*) AS total FROM stock_transfer_items sti
           LEFT JOIN inventory i ON i.id = sti.item_id
           WHERE sti.item_id = ? OR i.sku = ?`,
          [sku, sku],
        ],
        [
          `SELECT COUNT(*) AS total FROM stock_transfer_shortage_lines s
           LEFT JOIN inventory i ON i.id = s.item_id
           WHERE s.item_id = ? OR i.sku = ?`,
          [sku, sku],
        ],
        ['SELECT COUNT(*) AS total FROM inventory_lots WHERE sku = ?', [sku]],
        ['SELECT COUNT(*) AS total FROM expired_disposals WHERE sku = ?', [sku]],
        ['SELECT COUNT(*) AS total FROM expired_disposal_drafts WHERE sku = ?', [sku]],
        ['SELECT COUNT(*) AS total FROM stock_audit_items WHERE sku = ?', [sku]],
      ];
      let count = 0;
      for (const [sql, params] of checks) {
        const row = await db.get(sql, ...params);
        count += Number(row?.total ?? 0);
      }
      return { data: { count } };
    },
    { internal: true }
  );

  // 4. INTERNAL: POST /internal/inventories/restock (FR-IV-06b, UC-05b)
  router.post(
    '/internal/inventories/restock',
    async ({ db, req }) => {
      const idempotencyKey = requireIdempotencyKey(req);
      const body = await readJsonBody(req);
      const storeId = asText(body.storeId);
      const orderId = asText(body.orderId);
      const items = Array.isArray(body.items) ? body.items : [];

      if (!storeId) throw badRequest('Thiếu storeId khi hoàn kho.');
      if (items.length === 0) throw badRequest('Danh sách sản phẩm hoàn kho không được rỗng.');

      return executeIdempotent(
        db,
        {
          key: idempotencyKey,
          serviceName: 'InventoryService',
          payload: { action: 'restock', storeId, orderId, items },
        },
        () =>
          withTransaction(async (tx) => {
            const now = new Date();
            const restored = [];

            for (const rawItem of items) {
              const sku = asText(rawItem.sku || rawItem.productId);
              const qty = Math.floor(Number(rawItem.quantity));
              if (!sku || !Number.isFinite(qty) || qty <= 0) {
                throw badRequest('Dòng sản phẩm hoàn kho không hợp lệ.');
              }

              const res = await tx.run(
                `UPDATE inventory
                 SET quantity = quantity + ?, updated_at = ?
                 WHERE branch_id = ? AND sku = ?`,
                qty,
                now,
                storeId,
                sku
              );

              if (res.changes === 0) {
                const newRowId = `i_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
                await tx.run(
                  'INSERT INTO inventory (id, branch_id, sku, quantity, updated_at) VALUES (?, ?, ?, ?, ?)',
                  newRowId,
                  storeId,
                  sku,
                  qty,
                  now
                );
              }

              const updated = await tx.get(
                'SELECT quantity FROM inventory WHERE branch_id = ? AND sku = ?',
                storeId,
                sku
              );
              restored.push({
                productId: sku,
                sku,
                restoredQuantity: qty,
                currentQuantity: updated?.quantity ?? qty,
              });
            }

            return {
              data: {
                storeId,
                orderId: orderId || null,
                items: restored,
                restoredAt: now.toISOString(),
              },
            };
          })
      );
    },
    { internal: true }
  );
};
