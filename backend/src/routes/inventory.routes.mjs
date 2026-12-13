import { readJsonBody } from '../http/respond.mjs';
import * as inventoryService from '../services/inventory.service.mjs';
import * as expiredDisposalsService from '../services/expiredDisposals.service.mjs';

const MAX_DISPOSAL_BODY_BYTES = 75 * 1024 * 1024;
const MAX_PURCHASE_RECEIPT_BODY_BYTES = 15 * 1024 * 1024;

export const registerInventoryRoutes = (router) => {
  router.get(
    '/api/inventory',
    ({ db, auth, query }) => inventoryService.list(db, auth, query),
    { permission: 'inventory' }
  );

  router.get(
    '/api/inventory/expiry-lots',
    ({ db, auth, query }) => expiredDisposalsService.expiryLots(db, auth, query),
    { permission: 'inventory' }
  );

  router.post(
    '/api/inventory/expired-disposals',
    async ({ db, auth, req }) =>
      expiredDisposalsService.create(db, auth, await readJsonBody(req, MAX_DISPOSAL_BODY_BYTES)),
    { permission: 'inventory' }
  );

  router.get(
    '/api/inventory/expired-disposals',
    ({ db, auth, query }) => expiredDisposalsService.list(db, auth, query),
    { permission: 'inventory' }
  );

  router.get(
    '/api/inventory/expired-disposals/:id/evidence',
    ({ db, auth, params }) => expiredDisposalsService.evidence(db, auth, params.id),
    { permission: 'inventory' }
  );

  router.get(
    '/api/inventory/expired-disposal-drafts',
    ({ db, auth }) => expiredDisposalsService.listDrafts(db, auth),
    { permission: 'inventory' }
  );

  router.put(
    '/api/inventory/expired-disposal-drafts/:id',
    async ({ db, auth, params, req }) =>
      expiredDisposalsService.saveDraft(db, auth, params.id, await readJsonBody(req)),
    { permission: 'inventory' }
  );

  router.delete(
    '/api/inventory/expired-disposal-drafts/:id',
    ({ db, auth, params }) => expiredDisposalsService.removeDraft(db, auth, params.id),
    { permission: 'inventory' }
  );

  router.post(
    '/api/purchase-receipts',
    async ({ db, auth, req }) =>
      inventoryService.purchaseReceipt(db, auth, await readJsonBody(req, MAX_PURCHASE_RECEIPT_BODY_BYTES)),
    { permission: 'import' }
  );

  // Sửa phiếu nhập đã lưu (nhập sai số lượng/giá) — tồn kho điều chỉnh theo chênh lệch.
  router.patch(
    '/api/purchase-receipts/:id',
    async ({ db, auth, params, req }) =>
      inventoryService.updatePurchaseReceipt(db, auth, params.id, await readJsonBody(req)),
    { permission: 'import' }
  );
};
