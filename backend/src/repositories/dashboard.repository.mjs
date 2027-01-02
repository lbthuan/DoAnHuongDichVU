/** Dashboard metrics are calculated from orders, inventory and staff records. */
import { config } from '../config.mjs';

const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const addDays = (date, days) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

export const getPeriodRanges = (period, now = new Date()) => {
  const today = startOfDay(now);

  if (period === 'TODAY') {
    const currentStart = today;
    const currentEnd = addDays(currentStart, 1);
    return {
      currentStart,
      currentEnd,
      previousStart: addDays(currentStart, -1),
      previousEnd: currentStart,
    };
  }

  if (period === 'THIS_WEEK') {
    const currentStart = addDays(today, -((today.getDay() + 6) % 7));
    const currentEnd = addDays(currentStart, 7);
    return {
      currentStart,
      currentEnd,
      previousStart: addDays(currentStart, -7),
      previousEnd: currentStart,
    };
  }

  if (period === 'THIS_YEAR') {
    const currentStart = new Date(now.getFullYear(), 0, 1);
    const currentEnd = new Date(now.getFullYear() + 1, 0, 1);
    const previousStart = new Date(now.getFullYear() - 1, 0, 1);
    return { currentStart, currentEnd, previousStart, previousEnd: currentStart };
  }

  const currentStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const currentEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const previousStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return { currentStart, currentEnd, previousStart, previousEnd: currentStart };
};

/** Lãi gộp của các đơn COMPLETED trong khoảng [from, to) — dùng chung cho dashboard legacy và báo cáo v1. */
export const getProfitMetrics = async (db, from, to, branchId = null) => {
  const row = await db.get(
    `SELECT
      COALESCE(SUM(CASE
        WHEN COALESCE(latest_import.import_price, p.cost_price) IS NOT NULL
        THEN CAST(oi.total AS BIGINT) -
             CAST(COALESCE(latest_import.import_price, p.cost_price) AS BIGINT) * oi.quantity
        ELSE 0 END), 0) AS profit_amount,
      COALESCE(SUM(CASE
        WHEN COALESCE(latest_import.import_price, p.cost_price) IS NULL
        THEN 1 ELSE 0 END), 0) AS missing_cost_lines,
      COALESCE(SUM(CASE
        WHEN latest_import.import_price IS NULL AND p.cost_price IS NOT NULL
        THEN 1 ELSE 0 END), 0) AS estimated_cost_lines
    FROM orders o
    JOIN order_items oi ON oi.order_id = o.id
    LEFT JOIN products p ON p.sku = oi.sku
    OUTER APPLY (
      SELECT TOP 1 sti.import_price
      FROM stock_transfer_items sti
      JOIN stock_transfers st ON st.id = sti.transfer_id
      JOIN inventory i ON i.id = sti.item_id
      WHERE i.sku = oi.sku
        AND st.to_branch_id = o.branch_id
        AND st.type = N'IMPORT'
        AND st.status = N'RECEIVED'
        AND st.created_at <= o.created_at
        AND sti.import_price IS NOT NULL
      ORDER BY st.created_at DESC, sti.id DESC, st.id DESC
    ) latest_import
    WHERE o.created_at >= ? AND o.created_at < ?
      AND o.status = 'COMPLETED'${branchId ? ' AND o.branch_id = ?' : ''}`,
    from,
    to,
    ...(branchId ? [branchId] : [])
  );

  return {
    profitAmount:
      Number(row?.missing_cost_lines ?? 0) > 0 ? null : Number(row?.profit_amount ?? 0),
    profitIsEstimated: Number(row?.estimated_cost_lines ?? 0) > 0,
  };
};

export const getOverview = async (db, period, branchId, now = new Date()) => {
  const { currentStart, currentEnd, previousStart } = getPeriodRanges(period, now);
  const orderBranchFilter = branchId ? ' AND branch_id = ?' : '';
  const inventoryBranchFilter = branchId ? ' AND i.branch_id = ?' : '';
  const staffBranchFilter = branchId ? ' AND branch_id = ?' : '';

  const [orders, lowStock, activeStaff] = await Promise.all([
    db.get(
      `SELECT
         COALESCE(SUM(CASE
           WHEN created_at >= ? AND created_at < ? AND status = 'COMPLETED'
           THEN total_amount ELSE 0 END), 0) AS current_revenue,
         COALESCE(SUM(CASE
           WHEN created_at >= ? AND created_at < ? AND status = 'COMPLETED'
           THEN total_amount ELSE 0 END), 0) AS previous_revenue,
         COALESCE(SUM(CASE
           WHEN created_at >= ? AND created_at < ? AND status <> 'CANCELLED'
           THEN 1 ELSE 0 END), 0) AS current_order_count,
         COALESCE(SUM(CASE
           WHEN created_at >= ? AND created_at < ? AND status <> 'CANCELLED'
           THEN 1 ELSE 0 END), 0) AS previous_order_count
       FROM orders
       WHERE created_at >= ? AND created_at < ?${orderBranchFilter}`,
      currentStart,
      currentEnd,
      previousStart,
      currentStart,
      currentStart,
      currentEnd,
      previousStart,
      currentStart,
      previousStart,
      currentEnd,
      ...(branchId ? [branchId] : [])
    ),
    db.get(
      `SELECT COUNT(*) AS total
       FROM inventory i
       JOIN products p ON p.sku = i.sku
       WHERE i.quantity <= p.min_threshold${inventoryBranchFilter}`,
      ...(branchId ? [branchId] : [])
    ),
    db.get(
      `SELECT COUNT(*) AS total
       FROM staff
       WHERE deleted_at IS NULL
         AND status = N'ACTIVE'
         AND last_active_at >= ?
         AND last_active_at <= ?${staffBranchFilter}`,
      new Date(now.getTime() - config.activeWindowMs),
      now,
      ...(branchId ? [branchId] : [])
    ),
  ]);

  const profit = await getProfitMetrics(db, currentStart, currentEnd, branchId);

  const currentRevenue = Number(orders.current_revenue ?? 0);
  const previousRevenue = Number(orders.previous_revenue ?? 0);
  const currentOrderCount = Number(orders.current_order_count ?? 0);
  const previousOrderCount = Number(orders.previous_order_count ?? 0);
  const revenueChangePercent =
    previousRevenue === 0
      ? currentRevenue > 0
        ? 100
        : 0
      : Number((((currentRevenue - previousRevenue) / previousRevenue) * 100).toFixed(1));

  return {
    overview: {
      todayRevenue: currentRevenue,
      yesterdayRevenue: previousRevenue,
      revenueChangePercent,
      todayOrderCount: currentOrderCount,
      activeStaffCount: Number(activeStaff.total ?? 0),
      lowStockItemCount: Number(lowStock.total ?? 0),
      profitAmount: profit.profitAmount,
      profitIsEstimated: profit.profitIsEstimated,
    },
    orderCountDelta: currentOrderCount - previousOrderCount,
  };
};

export const getRevenueChart = async (db, days, branchId, now = new Date()) => {
  const lastDay = startOfDay(now);
  const firstDay = addDays(lastDay, -(days - 1));
  const dayRanges = Array.from({ length: days }, (_, index) => {
    const start = addDays(firstDay, index);
    return { start, end: addDays(start, 1) };
  });
  const sums = dayRanges
    .map(
      (_, index) =>
        `COALESCE(SUM(CASE
          WHEN created_at >= ? AND created_at < ? AND status = 'COMPLETED'
          THEN total_amount ELSE 0 END), 0) AS day_${index}`
    )
    .join(', ');
  const branchFilter = branchId ? ' AND branch_id = ?' : '';
  const values = dayRanges.flatMap(({ start, end }) => [start, end]);
  const row = await db.get(
    `SELECT ${sums}
     FROM orders
     WHERE created_at >= ? AND created_at < ? AND status = 'COMPLETED'${branchFilter}`,
    ...values,
    firstDay,
    addDays(lastDay, 1),
    ...(branchId ? [branchId] : [])
  );
  const revenues = dayRanges.map((_, index) => Number(row?.[`day_${index}`] ?? 0));
  const maxRevenue = Math.max(...revenues);

  return dayRanges.map(({ start }, index) => ({
    day: String(start.getDate()).padStart(2, '0'),
    value: revenues[index] / 1_000_000,
    heightPercent: maxRevenue > 0 ? Math.round((revenues[index] / maxRevenue) * 100) : 0,
    ...(index === dayRanges.length - 1 ? { isActive: true } : {}),
  }));
};

export const getTopSellingProducts = async (db, branchId, limit = 5) => {
  const branchFilter = branchId ? ' AND o.branch_id = ?' : '';
  const rows = await db.all(
    `SELECT TOP (?) COALESCE(oi.sku, MIN(oi.id)) AS id, oi.name AS name,
            COALESCE(oi.sku, MIN(oi.id)) AS sku,
            SUM(oi.quantity) AS sold_quantity,
            SUM(oi.total) AS total_revenue
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     WHERE o.status = 'COMPLETED'${branchFilter}
     GROUP BY oi.name, oi.sku
     ORDER BY SUM(oi.quantity) DESC, SUM(oi.total) DESC, oi.name ASC`,
    limit,
    ...(branchId ? [branchId] : [])
  );
  return rows.map((row) => ({
    id: String(row.id), name: row.name, sku: row.sku,
    soldQuantity: Number(row.sold_quantity), totalRevenue: Number(row.total_revenue),
  }));
};
