/**
 * Loyalty Service Routes (Port 5005 — Đặc tả mục 2.6 & mục 3):
 *   1.  GET    /api/v1/loyalty/customers/lookup
 *   2.  GET    /api/v1/loyalty/promotions
 *   3.  POST   /api/v1/loyalty/promotions
 *   4.  PUT    /api/v1/loyalty/promotions/:promotionId
 *   5.  DELETE /api/v1/loyalty/promotions/:promotionId
 *   6.  GET    /api/v1/loyalty/config
 *   7.  PUT    /api/v1/loyalty/config
 *   8.  POST   /api/v1/loyalty/vouchers/redeem
 *   9.  GET    /api/v1/loyalty/customers/:customerId/points
 *   10. GET    /api/v1/loyalty/customers/:customerId/vouchers
 *   +   POST   /api/v1/loyalty/customers (đăng ký nhanh khách hàng tại quầy POS)
 *   +   Internal endpoints cho Order Service & Event fallback
 */
import { readJsonBody } from '../http/respond.mjs';
import { executeIdempotent, requireIdempotencyKey } from './idempotency.mjs';
import * as loyaltyService from './loyalty.v1.service.mjs';

export const registerLoyaltyV1Routes = (router) => {
  // 1. Tra cứu khách hàng theo SĐT hoặc mã QR
  router.get(
    '/api/v1/loyalty/customers/lookup',
    ({ db, query }) => loyaltyService.lookupCustomer(db, query),
    { permission: null }
  );

  // Đăng ký nhanh thẻ thành viên mới tại quầy POS
  router.post(
    '/api/v1/loyalty/customers',
    async ({ db, req }) => loyaltyService.registerCustomer(db, await readJsonBody(req)),
    { permission: null }
  );

  // 2. Danh sách chương trình khuyến mãi
  router.get(
    '/api/v1/loyalty/promotions',
    ({ db, query }) => loyaltyService.listPromotions(db, query),
    { permission: null }
  );

  // 3. Tạo chương trình khuyến mãi (Admin)
  router.post(
    '/api/v1/loyalty/promotions',
    async ({ db, req }) => loyaltyService.createPromotion(db, await readJsonBody(req)),
    { permission: null, roles: ['ADMIN'] }
  );

  // 4. Cập nhật chương trình khuyến mãi (Admin)
  router.put(
    '/api/v1/loyalty/promotions/:promotionId',
    async ({ db, params, req }) =>
      loyaltyService.updatePromotion(db, params.promotionId, await readJsonBody(req)),
    { permission: null, roles: ['ADMIN'] }
  );

  // 5. Xóa / tắt chương trình khuyến mãi (Admin)
  router.delete(
    '/api/v1/loyalty/promotions/:promotionId',
    ({ db, params }) => loyaltyService.deletePromotion(db, params.promotionId),
    { permission: null, roles: ['ADMIN'] }
  );

  // 6. Xem cấu hình quy đổi điểm & ngưỡng nâng hạng thẻ (Admin)
  router.get(
    '/api/v1/loyalty/config',
    async ({ db }) => ({ data: await loyaltyService.getConfig(db) }),
    { permission: null, roles: ['ADMIN'] }
  );

  // 7. Cập nhật cấu hình quy đổi điểm & ngưỡng nâng hạng thẻ (Admin)
  router.put(
    '/api/v1/loyalty/config',
    async ({ db, req }) => loyaltyService.updateConfig(db, await readJsonBody(req)),
    { permission: null, roles: ['ADMIN'] }
  );

  // 8. Đổi điểm lấy voucher (Idempotency-Key + DB Transaction)
  router.post(
    '/api/v1/loyalty/vouchers/redeem',
    async ({ db, req }) => {
      const key = requireIdempotencyKey(req);
      const body = await readJsonBody(req);
      return executeIdempotent(
        db,
        { key, serviceName: 'LoyaltyService', payload: body },
        () => loyaltyService.redeemVoucher(db, body)
      );
    },
    { permission: null }
  );

  // 9. Xem điểm, hạng thẻ & lịch sử tích/tiêu điểm
  router.get(
    '/api/v1/loyalty/customers/:customerId/points',
    ({ db, params, query }) => loyaltyService.getCustomerPoints(db, params.customerId, query),
    { permission: null }
  );

  // 10. Xem kho voucher cá nhân
  router.get(
    '/api/v1/loyalty/customers/:customerId/vouchers',
    ({ db, params, query }) => loyaltyService.getCustomerVouchers(db, params.customerId, query),
    { permission: null }
  );

  // INTERNAL: Kiểm tra mã voucher / khuyến mãi khi preview & checkout
  router.post(
    '/internal/loyalty/vouchers/validate',
    async ({ db, req }) => loyaltyService.validateVoucherInternal(db, await readJsonBody(req)),
    { internal: true }
  );

  // INTERNAL: Đánh dấu voucher đã sử dụng sau khi đơn hàng thanh toán thành công
  router.post(
    '/internal/loyalty/vouchers/use',
    async ({ db, req }) => loyaltyService.markVoucherUsedInternal(db, await readJsonBody(req)),
    { internal: true }
  );

  // INTERNAL: Nhận sự kiện order.completed dự phòng khi máy dev chưa bật RabbitMQ
  router.post(
    '/internal/loyalty/events/order-completed',
    async ({ db, req }) => ({
      data: await loyaltyService.processOrderCompletedEvent(db, await readJsonBody(req)),
    }),
    { internal: true }
  );
};
