// Vai trò tài khoản: ADMIN = chủ hệ thống, MANAGER = Quản lý chi nhánh, STAFF = nhân viên
export type UserRole = 'ADMIN' | 'MANAGER' | 'STAFF';

export interface Branch {
  id: string;
  name: string;
  address: string;
  isMainBranch?: boolean;
}

export interface User {
  id: string;
  name: string;
  email: string;
  permissions?: StaffPermissions;
  role: UserRole;
  staffRole?: string | null;
  branchId?: string; // Bắt buộc với MANAGER/STAFF, tuỳ chọn với ADMIN (chủ hệ thống)
  branchIds?: string[];
}

// Báo cáo tổng quan trong ngày
export interface DailyOverview {
  todayRevenue: number;
  yesterdayRevenue: number;
  revenueChangePercent: number; // % so sánh với hôm qua
  todayOrderCount: number;
  activeStaffCount: number;
  lowStockItemCount: number;
  profitAmount: number | null; // Lãi gộp; null khi không có giá vốn
  profitIsEstimated?: boolean;
}

// Doanh thu theo mốc thời gian
export interface RevenuePoint {
  timeLabel: string; // "08:00", "Ngày 01", "Tháng 05"
  revenue: number;
}

// Sản phẩm bán chạy
export interface TopProduct {
  id: string;
  name: string;
  sku: string;
  soldQuantity: number;
  totalRevenue: number;
  imageUrl?: string;
}

// Tồn kho & Sản phẩm
export interface InventoryItem {
  id: string;
  branchId: string;
  sku: string;
  name: string;
  currentStock: number;
  minThreshold: number; // Ngưỡng báo động sắp hết
  unit: string;
  price?: number;
  lastImportPrice?: number;
  category: string; // Danh mục sản phẩm, VD: "Trang phục", "Phụ kiện"
  barcode?: string; // Mã vạch (nếu có)
  capacityWeight?: string;
  appearanceDescription?: string;
  isLowStock: boolean;
}

// Phiếu kho (Nhập / Chuyển kho)
export type StockTransferType = 'IMPORT' | 'TRANSFER'; // Nhập kho hoặc Chuyển kho
/** Chờ chi nhánh nhận xác nhận → Đã nhận / Báo thiếu / Đã huỷ */
export type StockTransferStatus = 'PENDING' | 'RECEIVED' | 'SHORTAGE' | 'CANCELLED';

export interface StockTransferItem {
  itemId: string;
  itemName: string;
  quantity: number;
  unit: string;
  importPrice?: number;
  expiryDate?: string;
}

/** Chi tiết báo thiếu của một mặt hàng trong phiếu kho */
export interface StockTransferShortageLine {
  itemId: string;
  itemName: string;
  unit: string;
  expectedQuantity: number; // Số lượng ghi trên phiếu
  missingQuantity: number; // Số lượng báo thiếu
  receivedQuantity: number; // Số thực nhận = phiếu - thiếu
}

export interface StockTransferNote {
  id: string;
  code: string; // VD: "PNK-001", "PCK-102"
  type: StockTransferType;
  status: StockTransferStatus;
  fromBranchId?: string;
  fromBranchName?: string;
  toBranchId: string;
  toBranchName?: string;
  createdAt: string;
  createdByName: string;
  handlerName?: string; // Người chuyển hàng (nhân viên vận chuyển)
  receiverName?: string; // Người nhận tại chi nhánh đích
  handledByName?: string; // Người xác nhận nhận hàng / báo thiếu / huỷ phiếu
  items: StockTransferItem[];
  note?: string;
  shortageItems?: StockTransferShortageLine[]; // Chi tiết báo thiếu để chi nhánh gửi kiểm tra
  shortageNote?: string; // Ghi chú khi báo thiếu
  shortageReportedAt?: string; // Thời điểm báo thiếu
}

// Nhân viên
export type StaffStatus = 'ACTIVE' | 'LOCKED';
export type StaffRoleKey = 'MANAGER' | 'STAFF';
export type StaffPermissionKey =
  | 'orders'
  | 'products'
  | 'pricing'
  | 'import'
  | 'inventory'
  | 'revenue'
  | 'staff';
export type StaffPermissions = Record<StaffPermissionKey, boolean>;

export interface Staff {
  id: string;
  branchId: string;
  branchIds?: string[];
  code: string; // Mã nhân viên, VD: "NV001"
  name: string;
  phone: string;
  email: string;
  role: string; // "Quản lý" hoặc "Nhân viên"
  status: StaffStatus;
  isCashier: boolean;
  lastActiveAt?: string; // ISO String, app activity within the last 30 minutes
  isActive: boolean;
  joinedAt?: string; // Ngày vào làm (ISO)
  lastLoginAt?: string; // Lần đăng nhập gần nhất (ISO)
  permissions?: StaffPermissions; // Quyền chi tiết, mặc định theo vai trò
  lockReason?: string; // Lý do khoá tài khoản
}

// Đơn hàng
export type OrderStatus = 'COMPLETED' | 'CANCELLED' | 'PENDING';

export interface OrderItem {
  id: string;
  name: string;
  quantity: number;
  price: number;
  total: number;
}

export interface Order {
  id: string;
  code: string; // VD: "HD-20261128-001"
  branchId: string;
  cashierId: string;
  cashierName: string;
  customerName?: string;
  customerPhone?: string;
  createdAt: string;
  status: OrderStatus;
  totalAmount: number;
  items: OrderItem[];
  cancelReason?: string;
}
