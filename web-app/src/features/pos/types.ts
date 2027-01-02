export type UserRole = 'ADMIN' | 'MANAGER' | 'CASHIER' | 'CUSTOMER';

export interface AuthUser {
  userId: string;
  fullName: string;
  email: string;
  phone?: string;
  role: UserRole;
  storeId: string | null;
  storeName: string | null;
}

export interface PosProduct {
  productId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  sellingPrice: number;
  price: number;
  barcode: string | null;
  status: string;
  stockQuantity?: number;
  isLowStock?: boolean;
}

export interface StoreInventoryItem {
  inventoryId: string;
  storeId: string;
  productId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  sellingPrice: number;
  barcode: string | null;
  quantity: number;
  minQuantity: number;
  isLowStock: boolean;
  productStatus: string;
  updatedAt?: string;
}

export interface CartItem {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  price: number;
  quantity: number;
  maxStock?: number;
}

export interface LoyaltyCustomer {
  customerId: string;
  phone: string;
  fullName: string;
  email: string | null;
  qrCode: string;
  currentPoints: number;
  lifetimePoints: number;
  tier: 'MEMBER' | 'SILVER' | 'GOLD' | 'PLATINUM';
}

export interface CustomerPointTransaction {
  transactionId: string;
  orderId: string | null;
  type: 'EARN' | 'REDEEM' | string;
  points: number;
  balanceAfter: number;
  description: string | null;
  createdAt: string;
}

export interface CustomerPointsResult {
  customerId: string;
  fullName: string;
  phone: string;
  tier: 'MEMBER' | 'SILVER' | 'GOLD' | 'PLATINUM';
  currentPoints: number;
  lifetimePoints: number;
  history: CustomerPointTransaction[];
  meta: { page: number; size: number; total: number };
}

export interface LoyaltyVoucher {
  voucherId: string;
  code: string;
  customerId: string | null;
  promotionId: string | null;
  title: string;
  discountType: 'FIXED' | 'PERCENT';
  discountValue: number;
  maxDiscountAmount: number | null;
  minOrderAmount: number;
  status: 'AVAILABLE' | 'USED' | 'EXPIRED';
  expiresAt: string;
}

export interface LoyaltyPromotion {
  promotionId: string;
  code: string;
  name: string;
  description: string | null;
  discountType: 'FIXED' | 'PERCENT';
  discountValue: number;
  maxDiscountAmount: number | null;
  minOrderAmount: number;
  pointsCost: number;
  status: 'ACTIVE' | 'INACTIVE';
  startDate: string;
  endDate: string;
}

export interface OrderPreviewResult {
  items: Array<{
    productId: string;
    sku: string;
    name: string;
    unit: string;
    quantity: number;
    price: number;
    lineTotal: number;
  }>;
  subtotal: number;
  discountAmount: number;
  totalAmount: number;
  estimatedPoints: number;
  voucherCode: string | null;
  appliedVoucher: {
    id: string;
    code: string;
    title: string;
    discountType: string;
    discountValue: number;
  } | null;
  customer: LoyaltyCustomer | null;
}

export type PaymentMethod = 'CASH' | 'QR' | 'CARD' | 'TRANSFER';

export interface PosOrder {
  orderId: string;
  code: string;
  storeId: string;
  cashierId: string;
  cashierName: string;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  voucherCode: string | null;
  paymentMethod: PaymentMethod;
  status: 'PENDING' | 'COMPLETED' | 'CANCELLED';
  subtotal: number;
  discountAmount: number;
  totalAmount: number;
  pointsEarned: number;
  cancelReason: string | null;
  cancelledAt?: string | null;
  createdAt: string;
  items: Array<{
    itemId: string;
    productId: string;
    sku: string;
    name: string;
    quantity: number;
    price: number;
    lineTotal: number;
  }>;
}

export interface OrderReceipt {
  receiptTitle: string;
  brandName: string;
  store: {
    storeId: string;
    name: string;
    address: string;
  };
  orderId: string;
  code: string;
  status: string;
  createdAt: string;
  printedAt: string;
  cashier: {
    cashierId: string;
    name: string;
  };
  customer: {
    customerId: string | null;
    name: string;
    phone: string | null;
  };
  paymentMethod: PaymentMethod;
  voucherCode: string | null;
  items: PosOrder['items'];
  subtotal: number;
  discountAmount: number;
  totalAmount: number;
  pointsEarned: number;
  footerNote: string;
}
