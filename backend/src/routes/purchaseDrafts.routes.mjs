import { readJsonBody } from '../http/respond.mjs';
import * as purchaseDraftsService from '../services/purchaseDrafts.service.mjs';

const MAX_PURCHASE_DRAFT_BODY_BYTES = 15 * 1024 * 1024;

const IMPORT = { permission: 'import' };

export const registerPurchaseDraftRoutes = (router) => {
  router.get(
    '/api/purchase-drafts',
    ({ db, auth }) => purchaseDraftsService.list(db, auth),
    IMPORT
  );

  router.put(
    '/api/purchase-drafts/:id',
    async ({ db, auth, params, req }) =>
      purchaseDraftsService.save(
        db,
        auth,
        params.id,
        await readJsonBody(req, MAX_PURCHASE_DRAFT_BODY_BYTES)
      ),
    IMPORT
  );

  router.delete(
    '/api/purchase-drafts/:id',
    ({ db, auth, params }) => purchaseDraftsService.remove(db, auth, params.id),
    IMPORT
  );
};
