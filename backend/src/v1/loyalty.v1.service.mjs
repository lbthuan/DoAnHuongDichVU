/**
 * Nghiệp vụ Loyalty Service (Port 5005):
 *   - Tra cứu & đăng ký nhanh khách hàng thân thiết (SĐT / mã QR)
 *   - CRUD chương trình khuyến mãi (Admin)
 *   - Xem & cập nhật cấu hình quy đổi điểm / ngưỡng nâng hạng thẻ (Admin)
 *   - Đổi điểm lấy voucher trong 1 DB transaction (Idempotency-Key)
 *   - Xem điểm, hạng thẻ, lịch sử điểm và kho voucher cá nhân
 *   - Xác thực & đánh dấu sử dụng voucher (Internal API cho Order Service)
 *   - Nhận sự kiện `order.completed` từ RabbitMQ để cộng điểm & nâng hạng tự động
 */
import { withTransaction } from '../db/connection.mjs';
import { AppError, badRequest, notFound } from '../utils/errors.mjs';
import { newId } from '../utils/ids.mjs';

const asText = (v) => (typeof v === 'string' ? v.trim() : '');
const normalizePhone = (v) => asText(v).replace(/[\s.-]/g, '');
const asInt = (v, fallback = 0) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? n : fallback;
};
const clampPage = (v) => Math.max(asInt(v, 1), 1);
const clampSize = (v, fallback = 20) => Math.min(Math.max(asInt(v, fallback), 1), 100);

export const computeTier = (lifetimePoints, cfg) => {
  if (lifetimePoints >= cfg.platinumThreshold) return 'PLATINUM';
  if (lifetimePoints >= cfg.goldThreshold) return 'GOLD';
  if (lifetimePoints >= cfg.silverThreshold) return 'SILVER';
  return 'MEMBER';
};

const mapConfig = (row) => ({
  pointsPerAmount: row?.points_per_amount ?? 10000,
  silverThreshold: row?.silver_threshold ?? 100,
  goldThreshold: row?.gold_threshold ?? 500,
  platinumThreshold: row?.platinum_threshold ?? 1500,
  updatedAt: row?.updated_at ?? null,
});

const mapCustomer = (row) => ({
  customerId: row.id,
  phone: row.phone,
  fullName: row.full_name,
  email: row.email ?? null,
  qrCode: row.qr_code,
  currentPoints: row.current_points,
  lifetimePoints: row.lifetime_points,
  tier: row.tier,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const mapPromotion = (row) => ({
  promotionId: row.id,
  code: row.code,
  name: row.name,
  description: row.description ?? null,
  discountType: row.discount_type,
  discountValue: row.discount_value,
  maxDiscountAmount: row.max_discount_amount ?? null,
  minOrderAmount: row.min_order_amount,
  pointsCost: row.points_cost,
  usageLimit: row.usage_limit ?? null,
  usedCount: row.used_count,
  startDate: row.start_date,
  endDate: row.end_date,
  status: row.status,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const mapVoucher = (row) => ({
  voucherId: row.id,
  code: row.code,
  customerId: row.customer_id ?? null,
  promotionId: row.promotion_id ?? null,
  title: row.title,
  discountType: row.discount_type,
  discountValue: row.discount_value,
  maxDiscountAmount: row.max_discount_amount ?? null,
  minOrderAmount: row.min_order_amount,
  status: row.status,
  usedOrderId: row.used_order_id ?? null,
  usedAt: row.used_at ?? null,
  expiresAt: row.expires_at,
  createdAt: row.created_at,
});

export const getConfig = async (db) => {
  const row = await db.get("SELECT * FROM loyalty_config WHERE id = N'default'");
  return mapConfig(row);
};

export const updateConfig = async (db, body) => {
  const current = await getConfig(db);
  const pointsPerAmount =
    body.pointsPerAmount !== undefined ? asInt(body.pointsPerAmount, 0) : current.pointsPerAmount;
  const silverThreshold =
    body.silverThreshold !== undefined ? asInt(body.silverThreshold, -1) : current.silverThreshold;
  const goldThreshold =
    body.goldThreshold !== undefined ? asInt(body.goldThreshold, -1) : current.goldThreshold;
  const platinumThreshold =
    body.platinumThreshold !== undefined
      ? asInt(body.platinumThreshold, -1)
      : current.platinumThreshold;

  if (pointsPerAmount <= 0) {
    throw badRequest('Tỷ lệ quy đổi điểm (pointsPerAmount) phải lớn hơn 0.');
  }
  if (
    silverThreshold < 0 ||
    goldThreshold <= silverThreshold ||
    platinumThreshold <= goldThreshold
  ) {
    throw badRequest(
      'Ngưỡng nâng hạng thẻ phải thoả mãn: 0 <= SILVER < GOLD < PLATINUM.'
    );
  }

  const now = new Date();
  await db.run(
    `UPDATE loyalty_config
     SET points_per_amount = ?, silver_threshold = ?, gold_threshold = ?, platinum_threshold = ?, updated_at = ?
     WHERE id = N'default'`,
    pointsPerAmount,
    silverThreshold,
    goldThreshold,
    platinumThreshold,
    now
  );

  return { data: await getConfig(db) };
};

export const lookupCustomer = async (db, query) => {
  const phone = normalizePhone(query.phone);
  const qrCode = asText(query.qrCode);
  const keyword = asText(query.q);

  if (!phone && !qrCode && !keyword) {
    throw badRequest('Vui lòng truyền tham số phone hoặc qrCode để tra cứu khách hàng.');
  }

  let row = null;
  if (qrCode) {
    row = await db.get('SELECT * FROM loyalty_customers WHERE qr_code = ? OR id = ?', qrCode, qrCode);
  } else if (phone) {
    row = await db.get(
      "SELECT * FROM loyalty_customers WHERE REPLACE(REPLACE(phone, N' ', N''), N'.', N'') = ?",
      phone
    );
  } else {
    const clean = normalizePhone(keyword);
    row = await db.get(
      `SELECT TOP 1 * FROM loyalty_customers
       WHERE qr_code = ? OR id = ? OR REPLACE(phone, N' ', N'') = ?`,
      keyword,
      keyword,
      clean
    );
  }

  if (!row) {
    throw notFound('Không tìm thấy khách hàng thân thiết phù hợp.');
  }

  return { data: mapCustomer(row) };
};

/** Tạo nhanh thẻ khách hàng thân thiết ngay tại quầy POS. */
export const registerCustomer = async (db, body) => {
  const fullName = asText(body.fullName || body.name);
  const phone = normalizePhone(body.phone);
  const email = asText(body.email) || null;

  if (!fullName) throw badRequest('Vui lòng nhập họ tên khách hàng.', { fullName: 'Bắt buộc' });
  if (!/^\d{9,12}$/.test(phone)) {
    throw badRequest('Số điện thoại khách hàng không hợp lệ (9–12 chữ số).', {
      phone: 'Không hợp lệ',
    });
  }

  const existing = await db.get(
    "SELECT * FROM loyalty_customers WHERE REPLACE(phone, N' ', N'') = ?",
    phone
  );
  if (existing) {
    throw new AppError(
      409,
      'CUSTOMER_PHONE_EXISTS',
      `Số điện thoại ${phone} đã đăng ký cho khách hàng "${existing.full_name}".`
    );
  }

  const suffix = `${Date.now().toString(36).toUpperCase().slice(-4)}${Math.random().toString(36).toUpperCase().slice(2, 4)}`;
  const id = `CUS-${suffix}`;
  const qrCode = `QR-${id}`;
  const now = new Date();

  await db.run(
    `INSERT INTO loyalty_customers
       (id, phone, full_name, email, qr_code, current_points, lifetime_points, tier, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, 0, N'MEMBER', ?, ?)`,
    id,
    phone,
    fullName,
    email,
    qrCode,
    now,
    now
  );

  const created = await db.get('SELECT * FROM loyalty_customers WHERE id = ?', id);
  return { status: 201, data: mapCustomer(created) };
};

export const listPromotions = async (db, query) => {
  const page = clampPage(query.page);
  const size = clampSize(query.size, 20);
  const status = asText(query.status).toUpperCase();

  const where = [];
  const params = [];
  if (status === 'ACTIVE' || status === 'INACTIVE') {
    where.push('status = ?');
    params.push(status);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

  const countRow = await db.get(
    `SELECT COUNT(*) AS total FROM loyalty_promotions ${clause}`,
    ...params
  );
  const total = countRow?.total ?? 0;

  const rows = await db.all(
    `SELECT * FROM loyalty_promotions ${clause}
     ORDER BY created_at DESC, id DESC
     OFFSET ${(page - 1) * size} ROWS FETCH NEXT ${size} ROWS ONLY`,
    ...params
  );

  return {
    data: rows.map(mapPromotion),
    meta: { page, size, total },
  };
};

const parsePromotionInput = (body, existing = null) => {
  const code = asText(body.code ?? existing?.code).toUpperCase();
  const name = asText(body.name ?? existing?.name);
  const description =
    body.description !== undefined ? asText(body.description) || null : existing?.description ?? null;
  const discountType = asText(body.discountType ?? existing?.discount_type ?? 'FIXED').toUpperCase();
  const discountValue =
    body.discountValue !== undefined ? asInt(body.discountValue, 0) : existing?.discount_value ?? 0;
  const maxDiscountAmount =
    body.maxDiscountAmount !== undefined
      ? body.maxDiscountAmount === null || body.maxDiscountAmount === ''
        ? null
        : asInt(body.maxDiscountAmount, 0)
      : existing?.max_discount_amount ?? null;
  const minOrderAmount =
    body.minOrderAmount !== undefined
      ? asInt(body.minOrderAmount, 0)
      : existing?.min_order_amount ?? 0;
  const pointsCost =
    body.pointsCost !== undefined ? asInt(body.pointsCost, 0) : existing?.points_cost ?? 0;
  const usageLimit =
    body.usageLimit !== undefined
      ? body.usageLimit === null || body.usageLimit === ''
        ? null
        : asInt(body.usageLimit, 0)
      : existing?.usage_limit ?? null;
  const status = asText(body.status ?? existing?.status ?? 'ACTIVE').toUpperCase();

  const now = new Date();
  const defaultEnd = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);
  const startDate = body.startDate
    ? new Date(body.startDate)
    : existing?.start_date
      ? new Date(existing.start_date)
      : now;
  const endDate = body.endDate
    ? new Date(body.endDate)
    : existing?.end_date
      ? new Date(existing.end_date)
      : defaultEnd;

  if (!code) throw badRequest('Mã chương trình khuyến mãi (code) là bắt buộc.');
  if (!name) throw badRequest('Tên chương trình khuyến mãi (name) là bắt buộc.');
  if (!['FIXED', 'PERCENT'].includes(discountType)) {
    throw badRequest('discountType chỉ nhận FIXED hoặc PERCENT.');
  }
  if (discountValue <= 0 || (discountType === 'PERCENT' && discountValue > 100)) {
    throw badRequest('Giá trị giảm giá (discountValue) không hợp lệ.');
  }
  if (minOrderAmount < 0 || pointsCost < 0) {
    throw badRequest('Điều kiện đơn tối thiểu và điểm đổi không được âm.');
  }
  if (!['ACTIVE', 'INACTIVE'].includes(status)) {
    throw badRequest('status chỉ nhận ACTIVE hoặc INACTIVE.');
  }
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
    throw badRequest('Khoảng thời gian hiệu lực (startDate, endDate) không hợp lệ.');
  }

  return {
    code,
    name,
    description,
    discountType,
    discountValue,
    maxDiscountAmount,
    minOrderAmount,
    pointsCost,
    usageLimit,
    startDate,
    endDate,
    status,
  };
};

export const createPromotion = async (db, body) => {
  const input = parsePromotionInput(body);
  const dup = await db.get('SELECT id FROM loyalty_promotions WHERE code = ?', input.code);
  if (dup) {
    throw new AppError(409, 'PROMOTION_CODE_EXISTS', `Mã khuyến mãi "${input.code}" đã tồn tại.`);
  }

  const id = newId('PRM').toUpperCase();
  const now = new Date();
  await db.run(
    `INSERT INTO loyalty_promotions
       (id, code, name, description, discount_type, discount_value, max_discount_amount,
        min_order_amount, points_cost, usage_limit, used_count, start_date, end_date, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
    id,
    input.code,
    input.name,
    input.description,
    input.discountType,
    input.discountValue,
    input.maxDiscountAmount,
    input.minOrderAmount,
    input.pointsCost,
    input.usageLimit,
    input.startDate,
    input.endDate,
    input.status,
    now,
    now
  );

  const row = await db.get('SELECT * FROM loyalty_promotions WHERE id = ?', id);
  return { status: 201, data: mapPromotion(row) };
};

export const updatePromotion = async (db, promotionId, body) => {
  const existing = await db.get('SELECT * FROM loyalty_promotions WHERE id = ?', promotionId);
  if (!existing) throw notFound('Không tìm thấy chương trình khuyến mãi.');

  const input = parsePromotionInput(body, existing);
  if (input.code !== existing.code) {
    const dup = await db.get('SELECT id FROM loyalty_promotions WHERE code = ? AND id <> ?', input.code, promotionId);
    if (dup) {
      throw new AppError(409, 'PROMOTION_CODE_EXISTS', `Mã khuyến mãi "${input.code}" đã tồn tại.`);
    }
  }

  await db.run(
    `UPDATE loyalty_promotions
     SET code = ?, name = ?, description = ?, discount_type = ?, discount_value = ?,
         max_discount_amount = ?, min_order_amount = ?, points_cost = ?, usage_limit = ?,
         start_date = ?, end_date = ?, status = ?, updated_at = ?
     WHERE id = ?`,
    input.code,
    input.name,
    input.description,
    input.discountType,
    input.discountValue,
    input.maxDiscountAmount,
    input.minOrderAmount,
    input.pointsCost,
    input.usageLimit,
    input.startDate,
    input.endDate,
    input.status,
    new Date(),
    promotionId
  );

  const updated = await db.get('SELECT * FROM loyalty_promotions WHERE id = ?', promotionId);
  return { data: mapPromotion(updated) };
};

export const deletePromotion = async (db, promotionId) => {
  const existing = await db.get('SELECT * FROM loyalty_promotions WHERE id = ?', promotionId);
  if (!existing) throw notFound('Không tìm thấy chương trình khuyến mãi.');

  await db.run(
    "UPDATE loyalty_promotions SET status = N'INACTIVE', updated_at = ? WHERE id = ?",
    new Date(),
    promotionId
  );
  return { data: { promotionId, status: 'INACTIVE' } };
};

/** Đổi điểm lấy voucher trong 1 DB transaction (FR-LY-05, UC-11). */
export const redeemVoucher = async (db, body) => {
  const customerId = asText(body.customerId);
  const templateId = asText(body.voucherTemplateId || body.promotionId);
  if (!customerId) throw badRequest('Thiếu customerId cần đổi voucher.');
  if (!templateId) throw badRequest('Thiếu voucherTemplateId (mã chương trình khuyến mãi).');

  return withTransaction(async (tx) => {
    const customer = await tx.get('SELECT * FROM loyalty_customers WHERE id = ?', customerId);
    if (!customer) throw notFound('Không tìm thấy khách hàng.');

    const promo = await tx.get(
      'SELECT * FROM loyalty_promotions WHERE id = ? OR code = ?',
      templateId,
      templateId.toUpperCase()
    );
    if (!promo || promo.status !== 'ACTIVE') {
      throw badRequest('Chương trình voucher không tồn tại hoặc đã ngừng áp dụng.');
    }
    if (promo.points_cost <= 0) {
      throw badRequest('Chương trình này không hỗ trợ đổi bằng điểm tích lũy.');
    }

    const deductRes = await tx.run(
      `UPDATE loyalty_customers
       SET current_points = current_points - ?, updated_at = ?
       WHERE id = ? AND current_points >= ?`,
      promo.points_cost,
      new Date(),
      customer.id,
      promo.points_cost
    );
    if (deductRes.changes === 0) {
      throw badRequest(
        `Số điểm tích lũy không đủ (cần ${promo.points_cost} điểm, hiện có ${customer.current_points} điểm).`
      );
    }

    const refreshedCustomer = await tx.get('SELECT * FROM loyalty_customers WHERE id = ?', customer.id);
    const voucherId = newId('VCH').toUpperCase();
    const voucherCode = `VCH-${Math.random().toString(36).toUpperCase().slice(2, 8)}`;
    const now = new Date();
    const expiresAt = new Date(
      Math.min(
        new Date(promo.end_date).getTime(),
        now.getTime() + 60 * 24 * 60 * 60 * 1000
      )
    );

    await tx.run(
      `INSERT INTO loyalty_vouchers
         (id, code, customer_id, promotion_id, title, discount_type, discount_value,
          max_discount_amount, min_order_amount, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, N'AVAILABLE', ?, ?)`,
      voucherId,
      voucherCode,
      customer.id,
      promo.id,
      promo.name,
      promo.discount_type,
      promo.discount_value,
      promo.max_discount_amount,
      promo.min_order_amount,
      expiresAt,
      now
    );

    await tx.run(
      `INSERT INTO loyalty_point_transactions
         (id, customer_id, order_id, event_id, type, points, balance_after, description, created_at)
       VALUES (?, ?, NULL, NULL, N'REDEEM', ?, ?, ?, ?)`,
      newId('ptx'),
      customer.id,
      -promo.points_cost,
      refreshedCustomer.current_points,
      `Đổi ${promo.points_cost} điểm lấy voucher ${voucherCode} (${promo.name})`,
      now
    );

    const voucher = await tx.get('SELECT * FROM loyalty_vouchers WHERE id = ?', voucherId);
    return {
      status: 201,
      data: {
        voucher: mapVoucher(voucher),
        remainingPoints: refreshedCustomer.current_points,
      },
    };
  });
};

export const getCustomerPoints = async (db, customerId, query) => {
  const customer = await db.get('SELECT * FROM loyalty_customers WHERE id = ?', customerId);
  if (!customer) throw notFound('Không tìm thấy khách hàng.');

  const page = clampPage(query.page);
  const size = clampSize(query.size, 20);
  const countRow = await db.get(
    'SELECT COUNT(*) AS total FROM loyalty_point_transactions WHERE customer_id = ?',
    customerId
  );
  const total = countRow?.total ?? 0;

  const history = await db.all(
    `SELECT * FROM loyalty_point_transactions
     WHERE customer_id = ?
     ORDER BY created_at DESC, id DESC
     OFFSET ${(page - 1) * size} ROWS FETCH NEXT ${size} ROWS ONLY`,
    customerId
  );

  return {
    data: {
      customerId: customer.id,
      fullName: customer.full_name,
      phone: customer.phone,
      tier: customer.tier,
      currentPoints: customer.current_points,
      lifetimePoints: customer.lifetime_points,
      history: history.map((tx) => ({
        transactionId: tx.id,
        orderId: tx.order_id ?? null,
        type: tx.type,
        points: tx.points,
        balanceAfter: tx.balance_after,
        description: tx.description ?? null,
        createdAt: tx.created_at,
      })),
    },
    meta: { page, size, total },
  };
};

export const getCustomerVouchers = async (db, customerId, query = {}) => {
  const customer = await db.get('SELECT id FROM loyalty_customers WHERE id = ?', customerId);
  if (!customer) throw notFound('Không tìm thấy khách hàng.');

  // Tự động đánh dấu EXPIRED cho các voucher quá hạn (BR-LY-03)
  await db.run(
    `UPDATE loyalty_vouchers
     SET status = N'EXPIRED'
     WHERE customer_id = ? AND status = N'AVAILABLE' AND expires_at < ?`,
    customerId,
    new Date()
  );

  const page = clampPage(query?.page);
  const size = clampSize(query?.size, 20);
  const status = asText(query?.status).toUpperCase();
  const where = ['customer_id = ?'];
  const params = [customerId];
  if (['AVAILABLE', 'USED', 'EXPIRED'].includes(status)) {
    where.push('status = ?');
    params.push(status);
  }
  const clause = where.join(' AND ');

  const countRow = await db.get(
    `SELECT COUNT(*) AS total FROM loyalty_vouchers WHERE ${clause}`,
    ...params
  );
  const total = Number(countRow?.total ?? 0);

  const rows = await db.all(
    `SELECT * FROM loyalty_vouchers
     WHERE ${clause}
     ORDER BY created_at DESC, id DESC
     OFFSET ${(page - 1) * size} ROWS FETCH NEXT ${size} ROWS ONLY`,
    ...params
  );

  return {
    data: rows.map(mapVoucher),
    meta: {
      page,
      size,
      total,
      totalPages: Math.max(1, Math.ceil(total / size)),
    },
  };
};

const calculateDiscount = ({ discountType, discountValue, maxDiscountAmount, subtotal }) => {
  if (subtotal <= 0) return 0;
  let discount =
    discountType === 'PERCENT'
      ? Math.floor((subtotal * discountValue) / 100)
      : discountValue;
  if (maxDiscountAmount != null && maxDiscountAmount > 0) {
    discount = Math.min(discount, maxDiscountAmount);
  }
  return Math.min(discount, subtotal);
};

/** INTERNAL: Order Service kiểm tra mã giảm giá/voucher & thông tin khách khi preview / checkout. */
export const validateVoucherInternal = async (db, body) => {
  const code = asText(body.voucherCode).toUpperCase();
  const customerId = asText(body.customerId);
  const subtotal = Math.max(asInt(body.subtotal, 0), 0);
  const cfg = await getConfig(db);

  let customer = null;
  if (customerId) {
    const cusRow = await db.get(
      'SELECT * FROM loyalty_customers WHERE id = ? OR qr_code = ?',
      customerId,
      customerId
    );
    if (!cusRow) {
      throw badRequest(`Không tìm thấy khách hàng thân thiết "${customerId}".`);
    }
    customer = mapCustomer(cusRow);
  }

  if (!code) {
    return {
      data: {
        valid: true,
        voucher: null,
        discountAmount: 0,
        pointsPerAmount: cfg.pointsPerAmount,
        customer,
      },
    };
  }

  const now = new Date();

  // 1. Ưu tiên kiểm tra trong kho voucher cá nhân (`loyalty_vouchers`)
  const personal = await db.get('SELECT * FROM loyalty_vouchers WHERE UPPER(code) = ?', code);
  if (personal) {
    if (personal.status === 'USED') {
      throw badRequest(`Voucher "${code}" đã được sử dụng trước đó.`);
    }
    if (personal.status === 'EXPIRED' || new Date(personal.expires_at) < now) {
      await db.run("UPDATE loyalty_vouchers SET status = N'EXPIRED' WHERE id = ?", personal.id);
      throw badRequest(`Voucher "${code}" đã hết hạn sử dụng.`);
    }
    if (personal.customer_id && customer && personal.customer_id !== customer.customerId) {
      throw badRequest(`Voucher "${code}" thuộc về khách hàng khác.`);
    }
    if (personal.customer_id && !customer) {
      throw badRequest(`Voucher "${code}" yêu cầu quét thẻ khách hàng sở hữu.`);
    }
    if (subtotal < personal.min_order_amount) {
      throw badRequest(
        `Đơn hàng tối thiểu ${personal.min_order_amount.toLocaleString('vi-VN')}đ để áp dụng voucher "${code}".`
      );
    }

    const discountAmount = calculateDiscount({
      discountType: personal.discount_type,
      discountValue: personal.discount_value,
      maxDiscountAmount: personal.max_discount_amount,
      subtotal,
    });

    return {
      data: {
        valid: true,
        source: 'PERSONAL_VOUCHER',
        voucher: {
          id: personal.id,
          code: personal.code,
          title: personal.title,
          discountType: personal.discount_type,
          discountValue: personal.discount_value,
          minOrderAmount: personal.min_order_amount,
        },
        discountAmount,
        pointsPerAmount: cfg.pointsPerAmount,
        customer,
      },
    };
  }

  // 2. Kiểm tra mã chương trình khuyến mãi công khai (`loyalty_promotions`)
  const promo = await db.get('SELECT * FROM loyalty_promotions WHERE UPPER(code) = ?', code);
  if (!promo) {
    throw badRequest(`Mã giảm giá "${code}" không tồn tại.`);
  }
  if (promo.status !== 'ACTIVE') {
    throw badRequest(`Chương trình khuyến mãi "${code}" hiện không hoạt động.`);
  }
  if (now < new Date(promo.start_date) || now > new Date(promo.end_date)) {
    throw badRequest(`Mã khuyến mãi "${code}" nằm ngoài thời gian áp dụng.`);
  }
  if (promo.usage_limit != null && promo.used_count >= promo.usage_limit) {
    throw badRequest(`Mã khuyến mãi "${code}" đã hết lượt sử dụng.`);
  }
  if (subtotal < promo.min_order_amount) {
    throw badRequest(
      `Đơn hàng tối thiểu ${promo.min_order_amount.toLocaleString('vi-VN')}đ để dùng mã "${code}".`
    );
  }

  const discountAmount = calculateDiscount({
    discountType: promo.discount_type,
    discountValue: promo.discount_value,
    maxDiscountAmount: promo.max_discount_amount,
    subtotal,
  });

  return {
    data: {
      valid: true,
      source: 'PROMOTION',
      voucher: {
        id: promo.id,
        code: promo.code,
        title: promo.name,
        discountType: promo.discount_type,
        discountValue: promo.discount_value,
        minOrderAmount: promo.min_order_amount,
      },
      discountAmount,
      pointsPerAmount: cfg.pointsPerAmount,
      customer,
    },
  };
};

/** INTERNAL: Đánh dấu voucher/khuyến mãi đã dùng sau khi đơn hàng thanh toán thành công. */
export const markVoucherUsedInternal = async (db, body, options = {}) => {
  const code = asText(body.voucherCode).toUpperCase();
  const orderId = asText(body.orderId);
  if (!code) return { data: { used: false } };

  const runTx = options.runTx ?? withTransaction;
  return runTx(async (tx) => {
    const now = new Date();
    const personal = await tx.get('SELECT * FROM loyalty_vouchers WHERE UPPER(code) = ?', code);
    if (personal) {
      if (personal.status === 'USED' && personal.used_order_id === orderId) {
        return { data: { used: true, code: personal.code, source: 'PERSONAL_VOUCHER' } };
      }
      if (personal.status !== 'AVAILABLE') {
        throw new AppError(409, 'VOUCHER_UNAVAILABLE', `Voucher "${code}" không còn khả dụng.`);
      }
      const res = await tx.run(
        `UPDATE loyalty_vouchers
         SET status = N'USED', used_order_id = ?, used_at = ?
         WHERE id = ? AND status = N'AVAILABLE'`,
        orderId || null,
        now,
        personal.id
      );
      if (res.changes === 0) {
        throw new AppError(
          409,
          'VOUCHER_UNAVAILABLE',
          `Voucher "${code}" vừa được sử dụng ở giao dịch khác.`
        );
      }
      return { data: { used: true, code: personal.code, source: 'PERSONAL_VOUCHER' } };
    }

    const promo = await tx.get('SELECT * FROM loyalty_promotions WHERE UPPER(code) = ?', code);
    if (promo) {
      if (
        promo.status !== 'ACTIVE' ||
        now < new Date(promo.start_date) ||
        now > new Date(promo.end_date)
      ) {
        throw new AppError(409, 'VOUCHER_UNAVAILABLE', `Mã khuyến mãi "${code}" không còn khả dụng.`);
      }
      const res = await tx.run(
        `UPDATE loyalty_promotions
         SET used_count = used_count + 1, updated_at = ?
         WHERE id = ? AND status = N'ACTIVE' AND (usage_limit IS NULL OR used_count < usage_limit)`,
        now,
        promo.id
      );
      if (res.changes === 0) {
        throw new AppError(
          409,
          'VOUCHER_UNAVAILABLE',
          `Mã khuyến mãi "${code}" đã hết lượt sử dụng.`
        );
      }
      return { data: { used: true, code: promo.code, source: 'PROMOTION' } };
    }

    return { data: { used: false } };
  });
};

/**
 * Consumer xử lý sự kiện `order.completed` từ RabbitMQ (FR-LY-02, FR-LY-03, BR-LY-01, BR-LY-02).
 * Idempotent theo `orderId`: nhận trùng message không bao giờ cộng điểm 2 lần.
 */
export const processOrderCompletedEvent = async (db, event) => {
  const orderId = asText(event?.orderId);
  const customerId = asText(event?.customerId);
  const totalAmount = asInt(event?.totalAmount, 0);
  const eventId = asText(event?.eventId) || null;

  if (!orderId || !customerId || totalAmount <= 0) {
    return { skipped: true, reason: 'NO_CUSTOMER_OR_ZERO_TOTAL' };
  }

  return withTransaction(async (tx) => {
    const alreadyEarned = await tx.get(
      "SELECT id FROM loyalty_point_transactions WHERE order_id = ? AND type = N'EARN'",
      orderId
    );
    if (alreadyEarned) {
      return { skipped: true, reason: 'ALREADY_PROCESSED', transactionId: alreadyEarned.id };
    }

    const customer = await tx.get('SELECT * FROM loyalty_customers WHERE id = ?', customerId);
    if (!customer) {
      return { skipped: true, reason: 'CUSTOMER_NOT_FOUND' };
    }

    const cfg = await getConfig(tx);
    const earnedPoints = Math.floor(totalAmount / cfg.pointsPerAmount);
    if (earnedPoints <= 0) {
      return { skipped: true, reason: 'BELOW_POINT_THRESHOLD', earnedPoints: 0 };
    }

    const newCurrent = customer.current_points + earnedPoints;
    const newLifetime = customer.lifetime_points + earnedPoints;
    const newTier = computeTier(newLifetime, cfg);
    const now = new Date();

    await tx.run(
      `UPDATE loyalty_customers
       SET current_points = ?, lifetime_points = ?, tier = ?, updated_at = ?
       WHERE id = ?`,
      newCurrent,
      newLifetime,
      newTier,
      now,
      customer.id
    );

    const txId = newId('ptx');
    await tx.run(
      `INSERT INTO loyalty_point_transactions
         (id, customer_id, order_id, event_id, type, points, balance_after, description, created_at)
       VALUES (?, ?, ?, ?, N'EARN', ?, ?, ?, ?)`,
      txId,
      customer.id,
      orderId,
      eventId,
      earnedPoints,
      newCurrent,
      `Tích ${earnedPoints} điểm từ đơn hàng ${orderId}`,
      now
    );

    console.log(
      `  [loyalty] Cộng +${earnedPoints} điểm cho ${customer.full_name} (${customer.id}) từ đơn ${orderId} · hạng: ${newTier}`
    );

    return {
      processed: true,
      customerId: customer.id,
      earnedPoints,
      currentPoints: newCurrent,
      lifetimePoints: newLifetime,
      tier: newTier,
    };
  });
};
