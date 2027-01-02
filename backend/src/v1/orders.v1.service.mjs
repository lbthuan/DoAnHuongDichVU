/**
 * Nghiệp vụ Order Service v1 (Port 5004 — Đặc tả mục 2.5):
 *   1. POST /api/v1/orders/preview         (FR-OD-01: xem trước đơn, lấy giá chuẩn từ Catalog, tính voucher & điểm)
 *   2. POST /api/v1/orders                 (FR-OD-02, FR-OD-06, UC-10: tạo đơn Idempotent, trừ kho qua API nội bộ Inventory, phát event order.completed qua RabbitMQ)
 *   3. GET  /api/v1/orders                 (FR-OD-07, UC-19: lịch sử đơn phân trang, lọc ngày <= 31 ngày, trạng thái, thu ngân)
 *   4. GET  /api/v1/orders/:orderId        (FR-OD-03: chi tiết đơn)
 *   5. POST /api/v1/orders/:orderId/cancel (FR-OD-04, UC-05b: hủy đơn kèm hoàn kho qua API nội bộ Inventory)
 *   6. GET  /api/v1/orders/:orderId/receipt(FR-OD-05: xuất dữ liệu hóa đơn in tại quầy POS)
 *
 * Giữ nguyên 100% các file orders.service.mjs / orders.routes.mjs cũ của Mobile App.
 */
import crypto from 'node:crypto';
import { withTransaction } from '../db/connection.mjs';
import { canAccessBranch, isSystemAdmin } from '../middleware/auth.mjs';
import { notifyBranchMembers } from '../repositories/notifications.repository.mjs';
import { AppError, badRequest, forbidden, notFound } from '../utils/errors.mjs';
import { newId } from '../utils/ids.mjs';
import { callInternalService } from './httpClient.mjs';
import { executeIdempotent } from './idempotency.mjs';
import { publishOrderCompletedEvent } from './rabbitmq.mjs';

const asText = (v) => (typeof v === 'string' ? v.trim() : '');
const asInt = (v, fallback = 0) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? n : fallback;
};
const clampPage = (v) => Math.max(asInt(v, 1), 1);
const clampSize = (v, fallback = 20) => Math.min(Math.max(asInt(v, fallback), 1), 100);
const PAYMENT_METHODS = new Set(['CASH', 'CARD', 'TRANSFER', 'QR']);
const MAX_RANGE_MS = 31 * 24 * 60 * 60 * 1000;

/** Sinh khoá Idempotency con không bao giờ bị cắt cụt mất entropy khi key gốc dài 64 ký tự. */
export const deriveChildIdempotencyKey = (prefix, key) => {
  const candidate = `${prefix}:${key}`;
  if (candidate.length <= 64) return candidate;
  const digest = crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 48);
  return `${prefix}:${digest}`;
};

const buildOrderCode = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).toUpperCase().slice(2, 6);
  return `ORD-${y}${m}${d}-${rand}`;
};

const normalizeCartItems = (rawItems) => {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw badRequest('Giỏ hàng phải có ít nhất 1 sản phẩm.', { items: 'Bắt buộc' });
  }
  const merged = new Map();
  for (const entry of rawItems) {
    const productId = asText(entry?.productId || entry?.sku);
    const quantity = asInt(entry?.quantity, 0);
    if (!productId) {
      throw badRequest('Mỗi sản phẩm trong giỏ phải có productId.', { items: 'Thiếu productId' });
    }
    if (quantity <= 0) {
      throw badRequest(`Số lượng sản phẩm ${productId} phải lớn hơn 0.`, {
        items: 'Số lượng phải > 0',
      });
    }
    merged.set(productId, (merged.get(productId) ?? 0) + quantity);
  }
  return [...merged.entries()].map(([productId, quantity]) => ({ productId, quantity }));
};

/** Lấy giá bán chuẩn trực tiếp từ Catalog Service (BR-OD-02). */
const resolvePricedItems = async (cartItems, traceId) => {
  const catalogProducts = await callInternalService({
    service: 'catalog',
    method: 'POST',
    path: '/internal/products/batch',
    body: { productIds: cartItems.map((i) => i.productId) },
    caller: 'order-service',
    traceId,
  });

  const byKey = new Map();
  for (const prod of catalogProducts ?? []) {
    byKey.set(prod.sku, prod);
    if (prod.barcode) byKey.set(prod.barcode, prod);
  }

  return cartItems.map((item) => {
    const product = byKey.get(item.productId);
    if (!product) {
      throw badRequest(`Sản phẩm "${item.productId}" không tồn tại trong danh mục.`);
    }
    if (product.status && product.status !== 'ACTIVE') {
      throw new AppError(
        409,
        'PRODUCT_INACTIVE',
        `Sản phẩm "${product.name}" đã ngừng kinh doanh.`
      );
    }
    const lineTotal = product.sellingPrice * item.quantity;
    return {
      productId: product.sku,
      sku: product.sku,
      barcode: product.barcode ?? product.sku,
      name: product.name,
      unit: product.unit,
      quantity: item.quantity,
      price: product.sellingPrice,
      lineTotal,
    };
  });
};

const resolveCashierAndStore = (req, auth, queryStoreId = '', bodyStoreId = '') => {
  const cashierId = asText(req.headers['x-user-id']) || auth.id;
  const explicitStoreId =
    asText(queryStoreId) || asText(bodyStoreId) || asText(req.headers['x-store-id']);
  const storeId =
    explicitStoreId || asText(auth.branchId) || asText(auth.branchIds?.[0]);

  if (!isSystemAdmin(auth) && storeId && !canAccessBranch(auth, storeId)) {
    throw forbidden('Bạn không có quyền thao tác đơn hàng ở chi nhánh khác.');
  }

  if (!cashierId || !storeId) {
    throw badRequest(
      'Thiếu thông tin thu ngân (X-User-Id) hoặc chi nhánh bán hàng (X-Store-Id / storeId).',
      { storeId: 'Bắt buộc chọn chi nhánh khi bán hàng' }
    );
  }

  return { cashierId, storeId };
};

const mapOrderV1 = (row, items) => {
  const subtotal = row.subtotal ?? items.reduce((sum, i) => sum + i.total, 0);
  const discountAmount = row.discount_amount ?? 0;
  return {
    orderId: row.id,
    code: row.code,
    storeId: row.branch_id,
    cashierId: row.cashier_id,
    cashierName: row.cashier_name,
    customerId: row.customer_id ?? null,
    customerName: row.customer_name ?? null,
    customerPhone: row.customer_phone ?? null,
    voucherCode: row.voucher_code ?? null,
    paymentMethod: row.payment_method ?? 'CASH',
    status: row.status,
    subtotal,
    discountAmount,
    totalAmount: row.total_amount,
    pointsEarned: row.points_earned ?? 0,
    cancelReason: row.cancel_reason ?? null,
    cancelledAt: row.cancelled_at ?? null,
    createdAt: row.created_at,
    items: items.map((item) => ({
      itemId: item.id,
      productId: item.sku,
      sku: item.sku,
      name: item.name,
      quantity: item.quantity,
      price: item.price,
      lineTotal: item.total,
    })),
  };
};

const loadOrderV1 = async (db, orderIdOrCode) => {
  const row = await db.get(
    'SELECT * FROM orders WHERE id = ? OR code = ?',
    orderIdOrCode,
    orderIdOrCode
  );
  if (!row) return null;
  const items = await db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', row.id);
  return mapOrderV1(row, items);
};

// 1. POST /api/v1/orders/preview
export const previewOrder = async (req, body) => {
  const traceId = asText(req.headers['x-trace-id']);
  const cartItems = normalizeCartItems(body.items);
  const pricedItems = await resolvePricedItems(cartItems, traceId);
  const subtotal = pricedItems.reduce((sum, i) => sum + i.lineTotal, 0);

  const voucherCode = asText(body.voucherCode).toUpperCase() || null;
  const customerId = asText(body.customerId) || null;

  let discountAmount = 0;
  let pointsPerAmount = 10000;
  let appliedVoucher = null;
  let customer = null;

  if (voucherCode || customerId) {
    const loyaltyCheck = await callInternalService({
      service: 'loyalty',
      method: 'POST',
      path: '/internal/loyalty/vouchers/validate',
      body: { voucherCode, customerId, subtotal },
      caller: 'order-service',
      traceId,
    });
    discountAmount = loyaltyCheck?.discountAmount ?? 0;
    pointsPerAmount = loyaltyCheck?.pointsPerAmount ?? 10000;
    appliedVoucher = loyaltyCheck?.voucher ?? null;
    customer = loyaltyCheck?.customer ?? null;
  }

  const totalAmount = Math.max(0, subtotal - discountAmount);
  const estimatedPoints = customerId ? Math.floor(totalAmount / pointsPerAmount) : 0;

  return {
    data: {
      items: pricedItems,
      subtotal,
      discountAmount,
      totalAmount,
      estimatedPoints,
      voucherCode: appliedVoucher?.code ?? voucherCode,
      appliedVoucher,
      customer,
    },
  };
};

// 2. POST /api/v1/orders
export const createOrder = async (db, req, auth, idempotencyKey, body, query = {}) => {
  const traceId =
    asText(req.headers['x-trace-id']) || `trc_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const { cashierId, storeId } = resolveCashierAndStore(req, auth, query.storeId, body?.storeId);

  return executeIdempotent(
    db,
    {
      key: idempotencyKey,
      serviceName: 'OrderService',
      payload: { storeId, cashierId, body },
    },
    async () => {
      const cartItems = normalizeCartItems(body.items);
      const paymentMethod = asText(body.paymentMethod || 'CASH').toUpperCase();
      if (!PAYMENT_METHODS.has(paymentMethod)) {
        throw badRequest('Phương thức thanh toán không hợp lệ (CASH | CARD | TRANSFER | QR).');
      }

      const voucherCode = asText(body.voucherCode).toUpperCase() || null;
      const customerId = asText(body.customerId) || null;

      // Bước 1: Lấy giá chuẩn từ Catalog Service (BR-OD-02)
      const pricedItems = await resolvePricedItems(cartItems, traceId);
      const subtotal = pricedItems.reduce((sum, i) => sum + i.lineTotal, 0);

      // Bước 2: Kiểm tra voucher & khách hàng qua Loyalty Service
      let discountAmount = 0;
      let pointsPerAmount = 10000;
      let customer = null;
      if (voucherCode || customerId) {
        const loyaltyCheck = await callInternalService({
          service: 'loyalty',
          method: 'POST',
          path: '/internal/loyalty/vouchers/validate',
          body: { voucherCode, customerId, subtotal },
          caller: 'order-service',
          traceId,
        });
        discountAmount = loyaltyCheck?.discountAmount ?? 0;
        pointsPerAmount = loyaltyCheck?.pointsPerAmount ?? 10000;
        customer = loyaltyCheck?.customer ?? null;
      }

      const totalAmount = Math.max(0, subtotal - discountAmount);
      const pointsEarned = customer ? Math.floor(totalAmount / pointsPerAmount) : 0;
      const orderCode = buildOrderCode();
      const orderId = orderCode; // Định danh dạng ORD-YYYYMMDD-XXXX khớp đặc tả mục 5.1 (NVARCHAR(20) vừa khít 17 ký tự)
      const createdAt = new Date();
      const customerName = customer?.fullName || asText(body.customerName) || 'Khách lẻ';
      const customerPhone = customer?.phone || asText(body.customerPhone) || null;

      // Bước 3 (UC-10 mục 4): Khởi tạo đơn hàng ở trạng thái PENDING trước khi gọi trừ kho
      await withTransaction(async (tx) => {
        await tx.run(
          `INSERT INTO orders
             (id, code, branch_id, cashier_id, cashier_name, customer_id, customer_name, customer_phone,
              voucher_code, payment_method, status, subtotal, discount_amount, total_amount, points_earned, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, N'PENDING', ?, ?, ?, ?, ?)`,
          orderId,
          orderCode,
          storeId,
          cashierId,
          auth.name,
          customer?.customerId ?? customerId,
          customerName,
          customerPhone,
          voucherCode,
          paymentMethod,
          subtotal,
          discountAmount,
          totalAmount,
          pointsEarned,
          createdAt
        );

        for (let idx = 0; idx < pricedItems.length; idx += 1) {
          const item = pricedItems[idx];
          await tx.run(
            `INSERT INTO order_items (id, order_id, sku, name, quantity, price, total)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            newId('oi'),
            orderId,
            item.sku,
            item.name,
            item.quantity,
            item.price,
            item.lineTotal
          );
        }
      });

      // Bước 4 (UC-10 mục 5): Gọi API nội bộ đồng bộ sang Inventory Service để trừ kho
      try {
        await callInternalService({
          service: 'inventory',
          method: 'POST',
          path: '/internal/inventories/deduct',
          body: {
            storeId,
            orderId,
            items: pricedItems.map((i) => ({
              productId: i.productId,
              sku: i.sku,
              quantity: i.quantity,
            })),
          },
          caller: 'order-service',
          traceId,
          idempotencyKey: deriveChildIdempotencyKey('deduct', idempotencyKey),
        });
      } catch (err) {
        // UC-10 5a: Tồn kho không đủ hoặc lỗi trừ kho -> hủy đơn PENDING ngay
        await db.run(
          `UPDATE orders
           SET status = N'CANCELLED', cancel_reason = ?, cancelled_at = ?
           WHERE id = ?`,
          err.message?.slice(0, 290) || 'Lỗi trừ kho khi thanh toán',
          new Date(),
          orderId
        );
        throw err;
      }

      // Bước 5: Đánh dấu sử dụng voucher (nếu có); nếu voucher vừa bị tranh chấp thì hoàn kho bù trừ
      if (voucherCode) {
        try {
          await callInternalService({
            service: 'loyalty',
            method: 'POST',
            path: '/internal/loyalty/vouchers/use',
            body: { voucherCode, orderId, customerId: customer?.customerId ?? customerId },
            caller: 'order-service',
            traceId,
          });
        } catch (voucherErr) {
          await callInternalService({
            service: 'inventory',
            method: 'POST',
            path: '/internal/inventories/restock',
            body: {
              storeId,
              orderId,
              items: pricedItems.map((i) => ({ sku: i.sku, quantity: i.quantity })),
            },
            caller: 'order-service-compensate',
            traceId,
            idempotencyKey: deriveChildIdempotencyKey('comp', idempotencyKey),
          }).catch(() => {});
          await db.run(
            `UPDATE orders SET status = N'CANCELLED', cancel_reason = ?, cancelled_at = ? WHERE id = ?`,
            'Voucher không còn khả dụng khi chốt đơn',
            new Date(),
            orderId
          );
          throw voucherErr;
        }
      }

      // Bước 6 (UC-10 mục 6): Chuyển trạng thái đơn hàng sang COMPLETED
      await db.run("UPDATE orders SET status = N'COMPLETED' WHERE id = ?", orderId);

      // Báo cho nhân viên của chi nhánh và toàn bộ Admin khi bán hàng hoàn tất.
      notifyBranchMembers(db, [storeId], {
        type: 'ORDER',
        title: 'Đơn hàng mới',
        message: `Đơn ${orderCode} vừa hoàn tất, tổng tiền ${new Intl.NumberFormat('vi-VN').format(totalAmount)}đ.`,
        targetPath: '/(tabs)/orders',
        entityType: 'ORDER',
        entityId: orderId,
        eventKey: 'ORDER_COMPLETED',
      }).catch((err) => {
        console.error(`[order] Không thể gửi thông báo đơn hàng (${orderId}): ${err.message}`);
      });

      // Bước 7 (UC-10 mục 7): Phát sự kiện bất đồng bộ `order.completed` qua RabbitMQ (không chặn đơn hàng nếu broker lỗi)
      const eventPayload = {
        eventId: `evt_${crypto.randomUUID()}`,
        idempotencyKey,
        traceId,
        orderId,
        storeId,
        cashierId,
        customerId: customer?.customerId ?? customerId ?? null,
        totalAmount,
        items: pricedItems.map((i) => ({
          sku: i.barcode || i.sku,
          productId: i.productId,
          quantity: i.quantity,
          price: i.price,
        })),
        completedAt: new Date().toISOString(),
      };
      publishOrderCompletedEvent(eventPayload).catch((err) => {
        console.error(`[order] Lỗi phát sự kiện order.completed (${orderId}): ${err.message}`);
      });

      const saved = await loadOrderV1(db, orderId);
      return {
        status: 201,
        data: saved,
      };
    }
  );
};

// 3. GET /api/v1/orders
export const listOrdersV1 = async (db, req, auth, query) => {
  const page = clampPage(query.page);
  const size = clampSize(query.size, 20);
  const requestedStore = asText(query.storeId) || asText(query.branchId);
  const headerStore = asText(req.headers['x-store-id']);

  let storeId = null;
  if (!isSystemAdmin(auth)) {
    if (requestedStore && !canAccessBranch(auth, requestedStore)) {
      throw forbidden('Bạn chỉ được phép xem đơn hàng của chi nhánh mình.');
    }
    storeId = requestedStore || headerStore || auth.branchId;
  } else if (requestedStore && requestedStore !== 'ALL') {
    storeId = requestedStore;
  }

  const where = [];
  const params = [];
  if (storeId) {
    where.push('branch_id = ?');
    params.push(storeId);
  }

  const status = asText(query.status).toUpperCase();
  if (status && status !== 'ALL') {
    where.push('status = ?');
    params.push(status);
  }

  const cashierId = asText(query.cashierId);
  if (cashierId) {
    where.push('cashier_id = ?');
    params.push(cashierId);
  }

  const fromDateRaw = asText(query.fromDate);
  const toDateRaw = asText(query.toDate);
  let fromDate = null;
  let toDate = null;
  let toDateIsExclusive = false;

  if (fromDateRaw) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(fromDateRaw)) {
      fromDate = parseSummaryBound(fromDateRaw, 'fromDate', { isEndOfDayIfDateOnly: false });
    } else {
      fromDate = new Date(fromDateRaw);
      if (Number.isNaN(fromDate.getTime())) throw badRequest('fromDate không hợp lệ.');
    }
  }
  if (toDateRaw) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(toDateRaw)) {
      // Dùng mốc nửa mở đầu ngày kế tiếp theo giờ VN để tránh mất đơn 00:00–06:59 VN và lỗi làm tròn .999Z của mssql.
      toDate = parseSummaryBound(toDateRaw, 'toDate', { isEndOfDayIfDateOnly: true });
      toDateIsExclusive = true;
    } else {
      toDate = new Date(toDateRaw);
      if (Number.isNaN(toDate.getTime())) throw badRequest('toDate không hợp lệ.');
    }
  }
  if (fromDate && toDate) {
    if (toDateIsExclusive ? toDate <= fromDate : toDate < fromDate) {
      throw badRequest('toDate phải lớn hơn hoặc bằng fromDate.');
    }
    if (toDate.getTime() - fromDate.getTime() > MAX_RANGE_MS) {
      throw badRequest('Khoảng thời gian tra cứu đơn hàng không được vượt quá 31 ngày.');
    }
  }
  if (fromDate) {
    where.push('created_at >= ?');
    params.push(fromDate);
  }
  if (toDate) {
    where.push(toDateIsExclusive ? 'created_at < ?' : 'created_at <= ?');
    params.push(toDate);
  }

  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const countRow = await db.get(`SELECT COUNT(*) AS total FROM orders ${clause}`, ...params);
  const total = countRow?.total ?? 0;

  const rows = await db.all(
    `SELECT * FROM orders ${clause}
     ORDER BY created_at DESC, id DESC
     OFFSET ${(page - 1) * size} ROWS FETCH NEXT ${size} ROWS ONLY`,
    ...params
  );

  let items = [];
  if (rows.length > 0) {
    const ph = rows.map(() => '?').join(', ');
    items = await db.all(
      `SELECT * FROM order_items WHERE order_id IN (${ph}) ORDER BY id`,
      ...rows.map((r) => r.id)
    );
  }

  return {
    data: rows.map((r) =>
      mapOrderV1(
        r,
        items.filter((i) => i.order_id === r.id)
      )
    ),
    meta: { page, size, total },
  };
};

// 4. GET /api/v1/orders/:orderId
export const getOrderDetailV1 = async (db, auth, orderId) => {
  const order = await loadOrderV1(db, orderId);
  if (!order) throw notFound('Không tìm thấy đơn hàng.');
  if (!isSystemAdmin(auth) && !canAccessBranch(auth, order.storeId)) {
    throw forbidden('Bạn không có quyền xem đơn hàng của chi nhánh khác.');
  }
  return { data: order };
};

// 5. POST /api/v1/orders/:orderId/cancel (UC-05b: gọi API nội bộ Inventory để hoàn kho đồng bộ)
export const cancelOrderV1 = async (db, req, auth, orderId, idempotencyKey, body) => {
  const traceId =
    asText(req.headers['x-trace-id']) || `trc_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const reason = asText(body.reason || body.cancelReason);
  if (!reason) {
    throw badRequest('Vui lòng nhập lý do hủy đơn hàng.', { reason: 'Bắt buộc' });
  }

  return executeIdempotent(
    db,
    {
      key: idempotencyKey,
      serviceName: 'OrderService',
      payload: { action: 'cancel', orderId, reason },
    },
    async () => {
      const order = await loadOrderV1(db, orderId);
      if (!order) throw notFound('Không tìm thấy đơn hàng.');
      if (!isSystemAdmin(auth) && !canAccessBranch(auth, order.storeId)) {
        throw forbidden('Bạn không có quyền hủy đơn hàng của chi nhánh khác.');
      }
      if (order.status === 'CANCELLED') {
        throw new AppError(409, 'ORDER_ALREADY_CANCELLED', 'Đơn hàng này đã được hủy trước đó.');
      }

      // UC-05b bước 3: Nếu đơn đã COMPLETED (đã trừ kho), gọi hoàn kho đồng bộ qua API nội bộ Inventory.
      // Nếu Inventory lỗi/timeout -> ném lỗi ngay, giữ nguyên trạng thái đơn hàng (UC-05b 3a).
      if (order.status === 'COMPLETED' && order.items.length > 0) {
        const restockItems = order.items
          .filter((i) => i.sku)
          .map((i) => ({ productId: i.sku, sku: i.sku, quantity: i.quantity }));

        if (restockItems.length > 0) {
          await callInternalService({
            service: 'inventory',
            method: 'POST',
            path: '/internal/inventories/restock',
            body: {
              storeId: order.storeId,
              orderId: order.orderId,
              items: restockItems,
            },
            caller: 'order-service',
            traceId,
            idempotencyKey: deriveChildIdempotencyKey('restock', order.orderId),
          });
        }
      }

      await db.run(
        `UPDATE orders
         SET status = N'CANCELLED', cancel_reason = ?, cancelled_at = ?
         WHERE id = ?`,
        reason,
        new Date(),
        order.orderId
      );

      notifyBranchMembers(db, [order.storeId], {
        type: 'ORDER',
        title: 'Đơn hàng đã bị hủy',
        message: `Đơn ${order.code} đã bị hủy. Lý do: ${reason}`,
        targetPath: '/(tabs)/orders',
        entityType: 'ORDER',
        entityId: order.orderId,
        eventKey: 'ORDER_CANCELLED',
      }).catch((err) => {
        console.error(`[order] Không thể gửi thông báo hủy đơn (${order.orderId}): ${err.message}`);
      });

      return {
        data: await loadOrderV1(db, order.orderId),
      };
    }
  );
};

const resolveReceiptStoreInfo = async (storeId, traceId = '') => {
  const fallback = { name: `Chi nhánh ${storeId}`, address: '' };
  try {
    const stores = await callInternalService({
      service: 'identity',
      method: 'GET',
      path: '/internal/stores',
      caller: 'order-service',
      traceId,
    });
    const list = Array.isArray(stores)
      ? stores
      : Array.isArray(stores?.items)
        ? stores.items
        : [];
    const matched = list.find((s) => (s?.storeId ?? s?.id) === storeId);
    if (!matched) return fallback;
    return {
      name: asText(matched.name) || fallback.name,
      address: asText(matched.address),
    };
  } catch (err) {
    console.warn(
      `[order] Không lấy được thông tin chi nhánh ${storeId} từ Identity Service: ${err.message}`
    );
    return fallback;
  }
};

// 6. GET /api/v1/orders/:orderId/receipt
export const getOrderReceiptV1 = async (db, auth, orderId, req = null) => {
  const order = await loadOrderV1(db, orderId);
  if (!order) throw notFound('Không tìm thấy đơn hàng.');
  if (!isSystemAdmin(auth) && !canAccessBranch(auth, order.storeId)) {
    throw forbidden('Bạn không có quyền xuất hóa đơn của chi nhánh khác.');
  }

  const branch = await resolveReceiptStoreInfo(
    order.storeId,
    asText(req?.headers?.['x-trace-id'])
  );

  return {
    data: {
      receiptTitle: 'HÓA ĐƠN BÁN LẺ',
      brandName: 'STORE CHAIN POS',
      store: {
        storeId: order.storeId,
        name: branch.name,
        address: branch.address,
      },
      orderId: order.orderId,
      code: order.code,
      status: order.status,
      createdAt: order.createdAt,
      printedAt: new Date().toISOString(),
      cashier: {
        cashierId: order.cashierId,
        name: order.cashierName,
      },
      customer: {
        customerId: order.customerId,
        name: order.customerName ?? 'Khách lẻ',
        phone: order.customerPhone ?? null,
      },
      paymentMethod: order.paymentMethod,
      voucherCode: order.voucherCode,
      items: order.items,
      subtotal: order.subtotal,
      discountAmount: order.discountAmount,
      totalAmount: order.totalAmount,
      pointsEarned: order.pointsEarned,
      footerNote: 'Cảm ơn quý khách và hẹn gặp lại!',
    },
  };
};

/* ------------------------------------------------------------------ */
/*  INTERNAL: GET /internal/orders/summary (Report Service)            */
/* ------------------------------------------------------------------ */

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const pad2 = (n) => String(n).padStart(2, '0');

const vnDateKey = (date) => {
  const shifted = new Date(date.getTime() + VN_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
};

const vnMonthKey = (date) => {
  const shifted = new Date(date.getTime() + VN_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}`;
};

const vnMidnight = (year, monthIndex, day) =>
  new Date(Date.UTC(year, monthIndex, day) - VN_OFFSET_MS);

const parseSummaryBound = (raw, field, { isEndOfDayIfDateOnly = false } = {}) => {
  const value = asText(raw);
  if (!value) {
    throw badRequest(`Thiếu tham số ${field}.`, { [field]: 'Bắt buộc.' });
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split('-').map(Number);
    const date = vnMidnight(year, month - 1, day);
    if (vnDateKey(date) !== value) {
      throw badRequest(`Tham số ${field} không phải ngày hợp lệ.`, {
        [field]: 'Ngày không tồn tại.',
      });
    }
    return isEndOfDayIfDateOnly ? new Date(date.getTime() + DAY_MS) : date;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw badRequest(`Tham số ${field} không hợp lệ.`, {
      [field]: 'Phải là YYYY-MM-DD hoặc ISO timestamp.',
    });
  }
  return parsed;
};

const buildSummaryBuckets = (fromDate, toDate, granularity) => {
  const buckets = [];
  if (granularity === 'month') {
    const start = new Date(fromDate.getTime() + VN_OFFSET_MS);
    const end = new Date(toDate.getTime() - 1 + VN_OFFSET_MS);
    let year = start.getUTCFullYear();
    let month = start.getUTCMonth();
    const endYear = end.getUTCFullYear();
    const endMonth = end.getUTCMonth();
    while (year < endYear || (year === endYear && month <= endMonth)) {
      buckets.push({ key: `${year}-${pad2(month + 1)}`, label: `${pad2(month + 1)}/${year}` });
      month += 1;
      if (month > 11) {
        month = 0;
        year += 1;
      }
    }
    return buckets;
  }

  const startKey = vnDateKey(fromDate);
  const endKey = vnDateKey(new Date(toDate.getTime() - 1));
  const [sy, sm, sd] = startKey.split('-').map(Number);
  const [ey, em, ed] = endKey.split('-').map(Number);
  let cursor = Date.UTC(sy, sm - 1, sd);
  const endUtc = Date.UTC(ey, em - 1, ed);
  while (cursor <= endUtc) {
    const date = new Date(cursor);
    const key = `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
    buckets.push({ key, label: `${pad2(date.getUTCDate())}/${pad2(date.getUTCMonth() + 1)}` });
    cursor += DAY_MS;
  }
  return buckets;
};

/**
 * Tổng hợp doanh thu, số đơn, chuỗi theo bucket (UTC+7), top sản phẩm và doanh thu theo chi nhánh.
 */
export const getOrdersSummaryInternal = async (db, query = {}) => {
  const fromDate = parseSummaryBound(query.from, 'from', { isEndOfDayIfDateOnly: false });
  const toDate = parseSummaryBound(query.to, 'to', { isEndOfDayIfDateOnly: true });
  if (toDate <= fromDate) {
    throw badRequest('Khoảng thời gian không hợp lệ (to phải lớn hơn from).', {
      to: 'Phải lớn hơn from.',
    });
  }

  const spanMs = toDate.getTime() - fromDate.getTime();
  const hasPrevFrom = asText(query.previousFrom) !== '';
  const hasPrevTo = asText(query.previousTo) !== '';
  let previousFromDate;
  let previousToDate;

  if (hasPrevFrom || hasPrevTo) {
    if (!hasPrevFrom || !hasPrevTo) {
      throw badRequest('Cần truyền đủ cả previousFrom và previousTo.', {
        previousFrom: 'Thiếu previousFrom hoặc previousTo.',
      });
    }
    previousFromDate = parseSummaryBound(query.previousFrom, 'previousFrom', {
      isEndOfDayIfDateOnly: false,
    });
    previousToDate = parseSummaryBound(query.previousTo, 'previousTo', {
      isEndOfDayIfDateOnly: true,
    });
    if (previousToDate <= previousFromDate) {
      throw badRequest('Khoảng kỳ trước không hợp lệ (previousTo phải lớn hơn previousFrom).', {
        previousTo: 'Phải lớn hơn previousFrom.',
      });
    }
  } else {
    previousFromDate = new Date(fromDate.getTime() - spanMs);
    previousToDate = fromDate;
  }

  const rawStore = asText(query.storeId) || asText(query.branchId);
  const storeId = rawStore && rawStore.toUpperCase() !== 'ALL' ? rawStore : null;

  const rawGranularity = asText(query.granularity).toLowerCase();
  if (rawGranularity && rawGranularity !== 'day' && rawGranularity !== 'month') {
    throw badRequest('granularity chỉ nhận day hoặc month.', {
      granularity: 'Chỉ nhận day | month.',
    });
  }
  const granularity = rawGranularity || (spanMs <= 62 * DAY_MS ? 'day' : 'month');

  const rawLimitText =
    query.limit !== undefined && query.limit !== null ? asText(String(query.limit)) : '';
  let limit = 5;
  if (rawLimitText !== '') {
    const parsedLimit = Number(rawLimitText);
    if (!Number.isFinite(parsedLimit) || parsedLimit < 1) {
      throw badRequest('limit phải là số nguyên dương.', { limit: 'Phải là số nguyên dương.' });
    }
    limit = Math.min(Math.floor(parsedLimit), 50);
  }

  const minDate = new Date(Math.min(fromDate.getTime(), previousFromDate.getTime()));
  const maxDate = new Date(Math.max(toDate.getTime(), previousToDate.getTime()));
  const storeFilter = storeId ? ' AND branch_id = ?' : '';
  const storeParams = storeId ? [storeId] : [];

  const orderRows = await db.all(
    `SELECT id, branch_id, status, total_amount, created_at
     FROM orders
     WHERE created_at >= ? AND created_at < ?${storeFilter}`,
    minDate,
    maxDate,
    ...storeParams
  );

  const buckets = buildSummaryBuckets(fromDate, toDate, granularity);
  const totalsByKey = new Map(buckets.map((b) => [b.key, 0]));
  const byStoreMap = new Map();

  let revenue = 0;
  let previousRevenue = 0;
  let orderCount = 0;
  let previousOrderCount = 0;

  const currentFromMs = fromDate.getTime();
  const currentToMs = toDate.getTime();
  const prevFromMs = previousFromDate.getTime();
  const prevToMs = previousToDate.getTime();

  for (const row of orderRows) {
    const createdAtDate = new Date(row.created_at);
    const createdAtMs = createdAtDate.getTime();
    const status = String(row.status ?? '').toUpperCase();
    const amount = Number(row.total_amount ?? 0);

    if (createdAtMs >= currentFromMs && createdAtMs < currentToMs) {
      const rowStoreId = row.branch_id ?? null;
      if (status === 'COMPLETED') {
        revenue += amount;
        const bucketKey =
          granularity === 'month' ? vnMonthKey(createdAtDate) : vnDateKey(createdAtDate);
        if (totalsByKey.has(bucketKey)) {
          totalsByKey.set(bucketKey, totalsByKey.get(bucketKey) + amount);
        }
        if (rowStoreId) {
          const entry = byStoreMap.get(rowStoreId) ?? {
            storeId: rowStoreId,
            revenue: 0,
            orderCount: 0,
          };
          entry.revenue += amount;
          byStoreMap.set(rowStoreId, entry);
        }
      }
      if (status !== 'CANCELLED') {
        orderCount += 1;
        if (rowStoreId) {
          const entry = byStoreMap.get(rowStoreId) ?? {
            storeId: rowStoreId,
            revenue: 0,
            orderCount: 0,
          };
          entry.orderCount += 1;
          byStoreMap.set(rowStoreId, entry);
        }
      }
    }

    if (createdAtMs >= prevFromMs && createdAtMs < prevToMs) {
      if (status === 'COMPLETED') previousRevenue += amount;
      if (status !== 'CANCELLED') previousOrderCount += 1;
    }
  }

  const itemRows = await db.all(
    `SELECT oi.sku AS sku, oi.name AS name, oi.quantity AS quantity, oi.total AS total
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     WHERE o.status = N'COMPLETED'
       AND o.created_at >= ? AND o.created_at < ?${storeId ? ' AND o.branch_id = ?' : ''}`,
    fromDate,
    toDate,
    ...storeParams
  );

  const groupedProducts = new Map();
  for (const row of itemRows) {
    const sku = row.sku ?? null;
    const name = String(row.name ?? '');
    const groupKey = sku ?? `name:${name}`;
    const current = groupedProducts.get(groupKey) ?? {
      productId: sku,
      sku,
      name,
      soldQuantity: 0,
      totalRevenue: 0,
    };
    current.name = name || current.name;
    current.soldQuantity += Number(row.quantity ?? 0);
    current.totalRevenue += Number(row.total ?? 0);
    groupedProducts.set(groupKey, current);
  }

  const topProducts = [...groupedProducts.values()]
    .sort(
      (a, b) =>
        b.soldQuantity - a.soldQuantity ||
        b.totalRevenue - a.totalRevenue ||
        a.name.localeCompare(b.name)
    )
    .slice(0, limit);

  const byStore = [...byStoreMap.values()].sort(
    (a, b) => b.revenue - a.revenue || String(a.storeId).localeCompare(String(b.storeId))
  );

  const points = buckets.map((bucket) => ({
    key: bucket.key,
    label: bucket.label,
    revenue: totalsByKey.get(bucket.key) ?? 0,
  }));

  return {
    data: {
      storeId,
      from: fromDate.toISOString(),
      to: toDate.toISOString(),
      previousFrom: previousFromDate.toISOString(),
      previousTo: previousToDate.toISOString(),
      granularity,
      limit,
      revenue,
      previousRevenue,
      orderCount,
      previousOrderCount,
      points,
      topProducts,
      byStore,
    },
  };
};
