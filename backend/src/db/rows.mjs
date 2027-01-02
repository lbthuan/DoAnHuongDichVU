/**
 * Chuyển dòng SQL (snake_case) thành DTO app đang dùng (camelCase), kèm các
 * trường tính toán: isLowStock, isActive, permissions.
 */
import { config } from '../config.mjs';

export const PERMISSION_KEYS = [
  'orders',
  'products',
  'pricing',
  'import',
  'inventory',
  'revenue',
  'staff',
];

/**
 * Mật khẩu mặc định của mọi tài khoản nhân viên. Mọi nhân viên đều có tài
 * khoản đăng nhập ứng dụng; Admin đổi được qua chức năng Cá nhân.
 */
export const DEFAULT_STAFF_PASSWORD = '123456';

/**
 * Bộ quyền mặc định theo chức danh (khớp presets ở frontend). Nhân viên không
 * xem giá hoặc hồ sơ đồng nghiệp; Admin có thể cấp quyền giá riêng cho Quản lý.
 */
export const ROLE_PRESETS = {
  MANAGER: {
    orders: true,
    products: true,
    pricing: false,
    import: true,
    inventory: true,
    revenue: true,
    staff: true,
  },
  STAFF: {
    orders: true,
    products: true,
    pricing: false,
    import: true,
    inventory: true,
    revenue: true,
    staff: false,
  },
};

export const roleKeyOf = (role) =>
  role === 'Quản lý' || role === 'MANAGER' ? 'MANAGER' : 'STAFF';

export const staffRoleLabelOf = (role) =>
  roleKeyOf(role) === 'MANAGER' ? 'Quản lý' : 'Nhân viên';

/**
 * 3 vai trò tài khoản: ADMIN (chủ hệ thống), MANAGER (Quản lý chi nhánh),
 * STAFF (nhân viên). Mọi hồ sơ nhân viên đều có tài khoản đăng nhập.
 */
export const accountRoleOf = (role) =>
  roleKeyOf(role) === 'MANAGER' ? 'MANAGER' : 'STAFF';

/** SELECT chuẩn cho tồn kho — kèm thông tin sản phẩm. */
export const INVENTORY_SELECT = `
  SELECT i.id, i.branch_id, i.sku, i.quantity, i.updated_at,
         p.name, p.unit, p.price, p.category, p.min_threshold, p.barcode,
         p.capacity_weight, p.appearance_description,
         latest_import.import_price AS last_import_price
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
`;

export const mapBranch = (row) => ({
  id: row.id,
  name: row.name,
  address: row.address,
  isMainBranch: !!row.is_main_branch,
});

export const mapProduct = (row) => ({
  sku: row.sku,
  name: row.name,
  category: row.category,
  unit: row.unit,
  price: row.price,
  ...(row.barcode ? { barcode: row.barcode } : {}),
  ...(row.capacity_weight ? { capacityWeight: row.capacity_weight } : {}),
  ...(row.appearance_description ? { appearanceDescription: row.appearance_description } : {}),
  minThreshold: row.min_threshold,
  imageFile: row.image_file,
});

export const mapInventory = (row) => ({
  id: row.id,
  branchId: row.branch_id,
  sku: row.sku,
  name: row.name,
  currentStock: row.quantity,
  minThreshold: row.min_threshold,
  unit: row.unit,
  price: row.price,
  category: row.category,
  ...(row.last_import_price != null ? { lastImportPrice: row.last_import_price } : {}),
  ...(row.barcode ? { barcode: row.barcode } : {}),
  ...(row.capacity_weight ? { capacityWeight: row.capacity_weight } : {}),
  ...(row.appearance_description ? { appearanceDescription: row.appearance_description } : {}),
  isLowStock: row.quantity <= row.min_threshold,
});

export const mapOrderItem = (row) => ({
  id: row.id,
  name: row.name,
  quantity: row.quantity,
  price: row.price,
  total: row.total,
});

export const mapOrder = (row, items) => ({
  id: row.id,
  code: row.code,
  branchId: row.branch_id,
  cashierId: row.cashier_id,
  cashierName: row.cashier_name,
  ...(row.customer_name ? { customerName: row.customer_name } : {}),
  ...(row.customer_phone ? { customerPhone: row.customer_phone } : {}),
  createdAt: row.created_at,
  status: row.status,
  totalAmount: row.total_amount,
  ...(row.cancel_reason ? { cancelReason: row.cancel_reason } : {}),
  ...(row.cancelled_at ? { cancelledAt: row.cancelled_at } : {}),
  items,
});

/** Định dạng cột SQL DATE (useUTC: true -> 00:00:00Z) thành YYYY-MM-DD bằng UTC getters. */
export const formatSqlDateOnly = (value) =>
  value instanceof Date
    ? `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`
    : String(value).slice(0, 10);

/** Ngày hiện tại YYYY-MM-DD theo giờ Việt Nam (UTC+7). */
export const vnTodayDateString = (now = new Date()) => {
  const shifted = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
};

export const mapTransferItem = (row) => ({
  itemId: row.item_id,
  itemName: row.item_name,
  quantity: row.quantity,
  unit: row.unit,
  ...(row.import_price != null ? { importPrice: row.import_price } : {}),
  ...(row.expiry_date ? { expiryDate: formatSqlDateOnly(row.expiry_date) } : {}),
});

export const mapShortageLine = (row) => ({
  itemId: row.item_id,
  itemName: row.item_name,
  unit: row.unit,
  expectedQuantity: row.expected_quantity,
  missingQuantity: row.missing_quantity,
  receivedQuantity: row.received_quantity,
});

export const mapTransfer = (row, items, shortageItems) => ({
  id: row.id,
  code: row.code,
  type: row.type,
  status: row.status,
  ...(row.from_branch_id ? { fromBranchId: row.from_branch_id } : {}),
  ...(row.from_branch_name ? { fromBranchName: row.from_branch_name } : {}),
  toBranchId: row.to_branch_id,
  ...(row.to_branch_name ? { toBranchName: row.to_branch_name } : {}),
  createdAt: row.created_at,
  createdByName: row.created_by_name,
  ...(row.handler_name ? { handlerName: row.handler_name } : {}),
  ...(row.receiver_name ? { receiverName: row.receiver_name } : {}),
  ...(row.handled_by_name ? { handledByName: row.handled_by_name } : {}),
  ...(row.note ? { note: row.note } : {}),
  items,
  shortageItems,
  ...(row.shortage_note ? { shortageNote: row.shortage_note } : {}),
  ...(row.shortage_reported_at ? { shortageReportedAt: row.shortage_reported_at } : {}),
  ...(row.reject_reason ? { rejectReason: row.reject_reason } : {}),
});

/** Nhân viên được xem là đang hoạt động nếu dùng ứng dụng trong 30 phút gần nhất. */
export const isActive = (row) => {
  if (!row.last_active_at) return false;
  const lastActive = new Date(row.last_active_at).getTime();
  if (Number.isNaN(lastActive)) return false;
  const elapsed = Date.now() - lastActive;
  return elapsed >= 0 && elapsed <= config.activeWindowMs;
};

export const mapStaff = (row, permissions, branchIds = [row.branch_id]) => ({
  id: row.id,
  branchId: row.branch_id,
  branchIds,
  code: row.code,
  name: row.name,
  ...(row.phone ? { phone: row.phone } : {}),
  email: row.email,
  role: row.role,
  status: row.status,
  isCashier: !!row.is_cashier,
  ...(row.last_active_at ? { lastActiveAt: row.last_active_at } : {}),
  isActive: isActive(row),
  ...(row.joined_at ? { joinedAt: row.joined_at } : {}),
  ...(row.last_login_at ? { lastLoginAt: row.last_login_at } : {}),
  ...(row.lock_reason ? { lockReason: row.lock_reason } : {}),
  permissions,
});

export const emptyPermissions = () =>
  Object.fromEntries(PERMISSION_KEYS.map((key) => [key, false]));

export const mapAccount = (row) => ({
  userId: row.user_id,
  ...(row.staff_id ? { staffId: row.staff_id } : {}),
  name: row.name,
  email: row.email,
  passwordHash: row.password_hash,
  role: row.role,
  ...(row.branch_id ? { branchId: row.branch_id } : {}),
});
