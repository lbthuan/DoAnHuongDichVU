import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { generateIdempotencyKey } from '../../services/apiClient';
import { listStores, type Store } from '../admin/storesApi';
import { listNotifications } from './notificationsApi';
import { posApi } from './posApi';
import type {
  CartItem,
  CustomerPointsResult,
  LoyaltyCustomer,
  LoyaltyPromotion,
  LoyaltyVoucher,
  OrderPreviewResult,
  PaymentMethod,
  PosOrder,
  PosProduct,
} from './types';

type WorkspaceMode = 'FAST' | 'GRID' | 'SPLIT';

interface InvoiceTab {
  id: string;
  label: string;
  cart: CartItem[];
  customerQuery: string;
  customer: LoyaltyCustomer | null;
  customerVouchers: LoyaltyVoucher[];
  voucherCode: string;
  appliedCode: string;
  paymentMethod: PaymentMethod;
  cashTendered: string;
  note: string;
  checkoutIdemKey: string;
}

const MAX_INVOICE_TABS = 6;

const createInvoiceTab = (index: number): InvoiceTab => ({
  id: `inv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
  label: `Hóa đơn ${index}`,
  cart: [],
  customerQuery: '',
  customer: null,
  customerVouchers: [],
  voucherCode: '',
  appliedCode: '',
  paymentMethod: 'CASH',
  cashTendered: '',
  note: '',
  checkoutIdemKey: generateIdempotencyKey('ord'),
});

const formatVnd = (amount: number) => `${Math.round(amount).toLocaleString('vi-VN')}đ`;
const formatNumber = (amount: number) => Math.round(amount).toLocaleString('vi-VN');

const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Tiền mặt',
  TRANSFER: 'Chuyển khoản',
  CARD: 'Thẻ',
  QR: 'Quét QR',
};

const computeQuickCashOptions = (total: number): number[] => {
  if (total <= 0) return [50000, 100000, 200000, 500000];
  const set = new Set<number>([total]);
  const roundUp10k = Math.ceil(total / 10000) * 10000;
  const roundUp50k = Math.ceil(total / 50000) * 50000;
  const roundUp100k = Math.ceil(total / 100000) * 100000;
  [roundUp10k, roundUp10k + 10000, roundUp50k, roundUp100k, 200000, 500000].forEach((val) => {
    if (val >= total) set.add(val);
  });
  return Array.from(set)
    .sort((a, b) => a - b)
    .slice(0, 5);
};

export const PosPage: React.FC = () => {
  const { user, lastHeartbeatAt, activeStoreId, setActiveStoreId, logout } = useAuth();
  const navigate = useNavigate();

  const isAdmin = user?.role === 'ADMIN';
  const canManage = user?.role === 'ADMIN' || user?.role === 'MANAGER';

  const omniInputRef = useRef<HTMLInputElement>(null);
  const omniWrapRef = useRef<HTMLDivElement>(null);
  const customerInputRef = useRef<HTMLInputElement>(null);
  const nextTabNumberRef = useRef<number>(2);
  const activeStoreIdRef = useRef<string>(activeStoreId);
  activeStoreIdRef.current = activeStoreId;

  // Multi-tab hóa đơn song song (Hóa đơn 1, Hóa đơn 2, +)
  const [tabs, setTabs] = useState<InvoiceTab[]>(() => [createInvoiceTab(1)]);
  const [activeTabId, setActiveTabId] = useState<string>(() => '');
  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId]
  );

  useEffect(() => {
    if (!activeTabId && tabs[0]) {
      setActiveTabId(tabs[0].id);
    }
  }, [activeTabId, tabs]);

  const updateActiveTab = useCallback(
    (updater: (tab: InvoiceTab) => InvoiceTab) => {
      setTabs((prev) =>
        prev.map((tab) => (tab.id === (activeTab?.id ?? prev[0]?.id) ? updater(tab) : tab))
      );
    },
    [activeTab?.id]
  );

  // Chế độ làm việc: FAST (Bảng hóa đơn KiotViet), GRID (Lưới sản phẩm Square), SPLIT (Cả hai)
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('FAST');
  const [barcodeMode, setBarcodeMode] = useState(false);

  // Omni-search trên Topbar (tìm hàng & quét mã vạch)
  const [omniQuery, setOmniQuery] = useState('');
  const [omniOpen, setOmniOpen] = useState(false);
  const [omniHighlight, setOmniHighlight] = useState(0);

  const [stores, setStores] = useState<Store[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  );

  const [products, setProducts] = useState<PosProduct[]>([]);
  const [promotions, setPromotions] = useState<LoyaltyPromotion[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');

  const [preview, setPreview] = useState<OrderPreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  // Modals
  const [ordersModalOpen, setOrdersModalOpen] = useState(false);
  const [recentOrders, setRecentOrders] = useState<PosOrder[]>([]);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const [newCustomerModalOpen, setNewCustomerModalOpen] = useState(false);
  const [newCusName, setNewCusName] = useState('');
  const [newCusPhone, setNewCusPhone] = useState('');
  const [redeemModalOpen, setRedeemModalOpen] = useState(false);

  const [pointsModalOpen, setPointsModalOpen] = useState(false);
  const [pointsLoading, setPointsLoading] = useState(false);
  const [pointsError, setPointsError] = useState<string | null>(null);
  const [pointsData, setPointsData] = useState<CustomerPointsResult | null>(null);

  const notify = (type: 'ok' | 'error', text: string) => {
    setToast({ type, text });
  };

  // Cập nhật đồng hồ góc phải giống KiotViet
  useEffect(() => {
    const timer = window.setInterval(() => {
      setClockText(
        new Date().toLocaleString('vi-VN', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      );
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  // Đóng dropdown tìm hàng khi bấm ra ngoài
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (omniWrapRef.current && !omniWrapRef.current.contains(e.target as Node)) {
        setOmniOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Tải chi nhánh động từ GET /api/v1/stores cho Admin + số thông báo chưa đọc (không re-fetch khi đổi activeStoreId)
  useEffect(() => {
    let cancelled = false;
    if (isAdmin) {
      listStores()
        .then((items) => {
          if (cancelled) return;
          setStores(items);
          if (items.length > 0 && !items.some((s) => s.id === activeStoreIdRef.current)) {
            const main = items.find((s) => s.isMainBranch) ?? items[0];
            setActiveStoreId(main.id);
          }
        })
        .catch(() => {
          if (!cancelled) setStores([]);
        });
    }
    listNotifications(20)
      .then((res) => {
        if (!cancelled) setUnreadCount(res.unreadCount);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAdmin, setActiveStoreId]);

  const loadCatalogAndStock = useCallback(async () => {
    try {
      const [activeProds, invItems, activePromos] = await Promise.all([
        posApi.listActiveProducts(),
        posApi.listStoreInventory(activeStoreId).catch(() => []),
        posApi.listActivePromotions().catch(() => []),
      ]);

      const stockMap = new Map(invItems.map((i) => [i.sku, i]));
      const merged = activeProds.map((p) => {
        const st = stockMap.get(p.sku);
        return {
          ...p,
          stockQuantity: st ? st.quantity : 0,
          isLowStock: st ? st.isLowStock : true,
        };
      });

      setProducts(merged);
      setPromotions(activePromos);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Không tải được danh mục sản phẩm.');
    }
  }, [activeStoreId]);

  useEffect(() => {
    void loadCatalogAndStock();
  }, [loadCatalogAndStock]);

  // Tính preview mỗi khi giỏ hàng / khách hàng / voucher của tab hiện tại thay đổi
  const cartSignature = useMemo(
    () => activeTab.cart.map((i) => `${i.productId}:${i.quantity}`).join('|'),
    [activeTab.cart]
  );

  useEffect(() => {
    updateActiveTab((tab) => ({ ...tab, checkoutIdemKey: generateIdempotencyKey('ord') }));
    if (activeTab.cart.length === 0) {
      setPreview(null);
      return;
    }

    let cancelled = false;
    setPreviewLoading(true);
    posApi
      .previewOrder({
        items: activeTab.cart.map((item) => ({ productId: item.productId, quantity: item.quantity })),
        customerId: activeTab.customer?.customerId ?? null,
        voucherCode: activeTab.appliedCode || null,
      })
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch((err) => {
        if (!cancelled) {
          notify('error', err instanceof Error ? err.message : 'Lỗi tính trước đơn hàng.');
          if (activeTab.appliedCode) {
            updateActiveTab((tab) => ({ ...tab, appliedCode: '' }));
          }
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab.id, cartSignature, activeTab.customer?.customerId, activeTab.appliedCode]);

  const addProductToCart = useCallback(
    (prod: PosProduct) => {
      const maxStock = prod.stockQuantity ?? 9999;
      if (maxStock <= 0) {
        notify('error', `Sản phẩm "${prod.name}" đã hết hàng tại chi nhánh này.`);
        return;
      }
      updateActiveTab((tab) => {
        const existing = tab.cart.find((c) => c.productId === prod.productId);
        if (existing) {
          if (existing.quantity + 1 > maxStock) {
            notify('error', `Tồn kho "${prod.name}" chỉ còn ${maxStock} ${prod.unit}.`);
            return tab;
          }
          return {
            ...tab,
            cart: tab.cart.map((c) =>
              c.productId === prod.productId ? { ...c, quantity: c.quantity + 1 } : c
            ),
          };
        }
        return {
          ...tab,
          cart: [
            ...tab.cart,
            {
              productId: prod.productId,
              sku: prod.sku,
              name: prod.name,
              unit: prod.unit,
              price: prod.sellingPrice,
              quantity: 1,
              maxStock,
            },
          ],
        };
      });
    },
    [updateActiveTab]
  );

  const setCartItemQuantity = (productId: string, nextQty: number) => {
    updateActiveTab((tab) => ({
      ...tab,
      cart: tab.cart
        .map((item) => {
          if (item.productId !== productId) return item;
          if (nextQty <= 0) return null;
          if (item.maxStock !== undefined && nextQty > item.maxStock) {
            notify('error', `Tồn kho chỉ còn ${item.maxStock} ${item.unit}.`);
            return item;
          }
          return { ...item, quantity: nextQty };
        })
        .filter((x): x is CartItem => x !== null),
    }));
  };

  const removeCartItem = (productId: string) => {
    updateActiveTab((tab) => ({
      ...tab,
      cart: tab.cart.filter((item) => item.productId !== productId),
    }));
  };

  // Multi-tab controls
  const addNewTab = () => {
    if (tabs.length >= MAX_INVOICE_TABS) {
      notify('error', `Tối đa ${MAX_INVOICE_TABS} hóa đơn mở song song.`);
      return;
    }
    const created = createInvoiceTab(nextTabNumberRef.current);
    nextTabNumberRef.current += 1;
    setTabs((prev) => [...prev, created]);
    setActiveTabId(created.id);
  };

  const closeTab = (tabId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const target = tabs.find((t) => t.id === tabId);
    if (target && target.cart.length > 0) {
      if (!window.confirm(`Đóng "${target.label}" đang có ${target.cart.length} mặt hàng?`)) {
        return;
      }
    }
    if (tabs.length === 1) {
      const fresh = createInvoiceTab(1);
      nextTabNumberRef.current = 2;
      setTabs([fresh]);
      setActiveTabId(fresh.id);
      return;
    }
    const idx = tabs.findIndex((t) => t.id === tabId);
    const remaining = tabs.filter((t) => t.id !== tabId);
    setTabs(remaining);
    if (activeTab.id === tabId) {
      const nextActive = remaining[Math.max(0, idx - 1)] ?? remaining[0];
      setActiveTabId(nextActive.id);
    }
  };

  // Omni-search suggestions (Topbar dropdown)
  const omniSuggestions = useMemo(() => {
    const kw = omniQuery.trim().toLowerCase();
    const list = kw
      ? products.filter(
          (p) =>
            p.name.toLowerCase().includes(kw) ||
            p.sku.toLowerCase().includes(kw) ||
            (p.barcode && p.barcode.toLowerCase().includes(kw))
        )
      : products.slice(0, 8);
    return list.slice(0, 10);
  }, [products, omniQuery]);

  useEffect(() => {
    setOmniHighlight(0);
  }, [omniQuery]);

  const handleOmniSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = omniQuery.trim();
    if (!text) return;

    // Ưu tiên khớp chính xác barcode / SKU trong danh mục đã tải
    const exactLocal = products.find(
      (p) =>
        p.sku.toLowerCase() === text.toLowerCase() ||
        (p.barcode && p.barcode.toLowerCase() === text.toLowerCase())
    );
    if (exactLocal) {
      addProductToCart(exactLocal);
      setOmniQuery('');
      setOmniOpen(false);
      notify('ok', `Đã thêm: ${exactLocal.name} (${formatVnd(exactLocal.sellingPrice)})`);
      return;
    }

    // Nếu đang ở chế độ quét barcode hoặc là chuỗi mã vạch dài -> gọi API scanBarcode
    if (barcodeMode || /^[0-9A-Za-z-]{6,}$/.test(text)) {
      try {
        const scanned = await posApi.scanBarcode(text);
        const localMatch = products.find((p) => p.sku === scanned.sku);
        addProductToCart(localMatch ?? { ...scanned, stockQuantity: 99 });
        setOmniQuery('');
        setOmniOpen(false);
        notify('ok', `Đã quét: ${scanned.name} (${formatVnd(scanned.sellingPrice)})`);
        return;
      } catch {
        // Fallback sang danh sách gợi ý tên hàng bên dưới
      }
    }

    const picked = omniSuggestions[omniHighlight] ?? omniSuggestions[0];
    if (picked) {
      addProductToCart(picked);
      setOmniQuery('');
      setOmniOpen(false);
      notify('ok', `Đã thêm: ${picked.name}`);
    } else {
      notify('error', `Không tìm thấy sản phẩm khớp "${text}".`);
    }
  };

  const handleOmniKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!omniOpen || omniSuggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOmniHighlight((prev) => (prev + 1) % omniSuggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setOmniHighlight((prev) => (prev - 1 + omniSuggestions.length) % omniSuggestions.length);
    } else if (e.key === 'Escape') {
      setOmniOpen(false);
    }
  };

  // Loyalty customer lookup & point history
  const handleLookupCustomer = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const query = activeTab.customerQuery.trim();
    if (!query) return;
    try {
      const found = await posApi.lookupCustomer(query);
      const vouchers = await posApi.listCustomerVouchers(found.customerId).catch(() => []);
      updateActiveTab((tab) => ({
        ...tab,
        customer: found,
        customerVouchers: vouchers,
      }));
      notify(
        'ok',
        `Khách hàng: ${found.fullName} · Hạng ${found.tier} (${found.currentPoints} điểm)`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Không tìm thấy khách hàng.');
    }
  };

  const loadPointsHistory = useCallback(async (customerId: string, page = 1) => {
    setPointsLoading(true);
    setPointsError(null);
    try {
      const res = await posApi.getCustomerPoints(customerId, page, 12);
      setPointsData(res);
    } catch (err) {
      setPointsError(err instanceof Error ? err.message : 'Không tải được lịch sử điểm.');
    } finally {
      setPointsLoading(false);
    }
  }, []);

  const openPointsHistory = () => {
    if (!activeTab.customer) return;
    setPointsModalOpen(true);
    void loadPointsHistory(activeTab.customer.customerId, 1);
  };

  const handleRegisterCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await posApi.registerCustomer({
        fullName: newCusName,
        phone: newCusPhone,
      });
      updateActiveTab((tab) => ({
        ...tab,
        customer: created,
        customerVouchers: [],
        customerQuery: created.phone,
      }));
      setNewCustomerModalOpen(false);
      setNewCusName('');
      setNewCusPhone('');
      notify('ok', `Đã tạo thẻ thành viên mới cho ${created.fullName} (${created.qrCode}).`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Không đăng ký được khách hàng.');
    }
  };

  const handleRedeemPromotion = async (promo: LoyaltyPromotion) => {
    if (!activeTab.customer) return;
    try {
      const res = await posApi.redeemVoucher(
        activeTab.customer.customerId,
        promo.promotionId,
        generateIdempotencyKey('rdm')
      );
      const vouchers = await posApi.listCustomerVouchers(activeTab.customer.customerId);
      updateActiveTab((tab) => ({
        ...tab,
        customer: tab.customer ? { ...tab.customer, currentPoints: res.remainingPoints } : null,
        customerVouchers: vouchers,
        voucherCode: res.voucher.code,
        appliedCode: res.voucher.code,
      }));
      setRedeemModalOpen(false);
      notify('ok', `Đã đổi điểm thành công! Áp dụng ngay voucher ${res.voucher.code}.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Không đổi được điểm.');
    }
  };

  // Totals
  const totalQuantity = useMemo(
    () => activeTab.cart.reduce((sum, item) => sum + item.quantity, 0),
    [activeTab.cart]
  );
  const localSubtotal = useMemo(
    () => activeTab.cart.reduce((sum, item) => sum + item.price * item.quantity, 0),
    [activeTab.cart]
  );
  const displaySubtotal = preview?.subtotal ?? localSubtotal;
  const displayDiscount = preview?.discountAmount ?? 0;
  const displayTotal = preview?.totalAmount ?? Math.max(0, localSubtotal - displayDiscount);
  const displayPoints =
    preview?.estimatedPoints ?? (activeTab.customer ? Math.floor(displayTotal / 10000) : 0);

  const cashGiven = Number(activeTab.cashTendered.replace(/[^\d]/g, '')) || 0;
  const cashChange =
    activeTab.paymentMethod === 'CASH' && cashGiven > displayTotal ? cashGiven - displayTotal : 0;
  const quickCashOptions = useMemo(() => computeQuickCashOptions(displayTotal), [displayTotal]);

  const handleCheckout = useCallback(async () => {
    if (activeTab.cart.length === 0 || submitting || previewLoading) return;
    setSubmitting(true);
    try {
      const created = await posApi.checkoutOrder(
        {
          items: activeTab.cart.map((i) => ({ productId: i.productId, quantity: i.quantity })),
          customerId: activeTab.customer?.customerId ?? null,
          voucherCode: activeTab.appliedCode || null,
          paymentMethod: activeTab.paymentMethod,
        },
        activeTab.checkoutIdemKey,
        isAdmin ? activeStoreId : undefined
      );

      // Xóa sạch tab đã thanh toán (hoặc đóng nếu đang có > 1 tab)
      if (tabs.length > 1) {
        const remaining = tabs.filter((t) => t.id !== activeTab.id);
        setTabs(remaining);
        setActiveTabId(remaining[0].id);
      } else {
        updateActiveTab((tab) => ({
          ...tab,
          cart: [],
          voucherCode: '',
          appliedCode: '',
          cashTendered: '',
          note: '',
          checkoutIdemKey: generateIdempotencyKey('ord'),
        }));
      }
      navigate(`/pos/receipt/${encodeURIComponent(created.orderId)}`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Thanh toán thất bại.');
    } finally {
      setSubmitting(false);
    }
  }, [activeTab, submitting, previewLoading, isAdmin, activeStoreId, tabs, updateActiveTab, navigate]);

  // Keyboard shortcuts: F2 Barcode, F3 Omni-search, F4 Customer, F9 Checkout
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        setBarcodeMode(true);
        omniInputRef.current?.focus();
        setOmniOpen(true);
      } else if (e.key === 'F3') {
        e.preventDefault();
        setBarcodeMode(false);
        omniInputRef.current?.focus();
        setOmniOpen(true);
      } else if (e.key === 'F4') {
        e.preventDefault();
        customerInputRef.current?.focus();
      } else if (e.key === 'F9') {
        e.preventDefault();
        if (!previewLoading && !submitting) {
          void handleCheckout();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleCheckout, previewLoading, submitting]);

  const openOrdersHistory = async () => {
    setOrdersModalOpen(true);
    try {
      const list = await posApi.listOrders(activeStoreId, 20);
      setRecentOrders(list);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Không tải được lịch sử đơn.');
    }
  };

  const handleCancelOrder = async (order: PosOrder) => {
    const reason = window.prompt(`Nhập lý do hủy đơn ${order.code}:`, 'Khách đổi ý tại quầy');
    if (!reason || !reason.trim()) return;
    setCancellingId(order.orderId);
    try {
      await posApi.cancelOrder(order.orderId, reason.trim(), generateIdempotencyKey('cancel'));
      notify('ok', `Đã hủy đơn ${order.code} và hoàn lại tồn kho.`);
      const [list] = await Promise.all([
        posApi.listOrders(activeStoreId, 20),
        loadCatalogAndStock(),
      ]);
      setRecentOrders(list);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Không hủy được đơn hàng.');
    } finally {
      setCancellingId(null);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const categories = useMemo(() => {
    const set = new Set(products.map((p) => p.category));
    return ['ALL', ...Array.from(set)];
  }, [products]);

  const filteredGridProducts = useMemo(() => {
    const kw = omniQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategory !== 'ALL' && p.category !== selectedCategory) return false;
      if (!kw) return true;
      return (
        p.name.toLowerCase().includes(kw) ||
        p.sku.toLowerCase().includes(kw) ||
        (p.barcode && p.barcode.toLowerCase().includes(kw))
      );
    });
  }, [products, selectedCategory, omniQuery]);

  const cartQtyByProductId = useMemo(
    () => new Map(activeTab.cart.map((c) => [c.productId, c.quantity])),
    [activeTab.cart]
  );

  const currentStoreName = useMemo(() => {
    const matched = stores.find((s) => s.id === activeStoreId);
    if (matched) return matched.name;
    return user?.storeName || activeStoreId;
  }, [stores, activeStoreId, user?.storeName]);

  const pointsTotalPages = pointsData
    ? Math.max(1, Math.ceil(pointsData.meta.total / pointsData.meta.size))
    : 1;

  const renderInvoiceBoard = () => (
    <div className="pos-invoice-board">
      {activeTab.cart.length === 0 ? (
        <div className="pos-board-empty">
          <strong>{activeTab.label} chưa có sản phẩm</strong>
          <span>
            Gõ tên/SKU hoặc quét mã vạch ở thanh tìm kiếm <strong>(F3 / F2)</strong> phía trên,
            hoặc chọn nhanh bên dưới:
          </span>
          {products.length > 0 && (
            <div className="demo-chips" style={{ justifyContent: 'center', maxWidth: 620, marginTop: 4 }}>
              {products
                .filter((p) => (p.stockQuantity ?? 0) > 0)
                .slice(0, 6)
                .map((p) => (
                  <button
                    key={p.productId}
                    type="button"
                    className="chip"
                    onClick={() => addProductToCart(p)}
                  >
                    + {p.name} ({formatVnd(p.sellingPrice)})
                  </button>
                ))}
            </div>
          )}
        </div>
      ) : (
        <div className="pos-invoice-scroll">
          {activeTab.cart.map((item, idx) => (
            <div className="pos-line-card" key={item.productId}>
              <div className="pos-line-idx">{idx + 1}</div>
              <button
                type="button"
                className="pos-line-trash"
                onClick={() => removeCartItem(item.productId)}
                title="Xóa dòng này"
                aria-label={`Xóa ${item.name}`}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                  <path d="M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                </svg>
              </button>
              <div className="pos-line-sku">{item.sku}</div>
              <div style={{ minWidth: 0 }}>
                <div className="pos-line-name" title={item.name}>
                  {item.name}
                </div>
                <div className="pos-line-sub">
                  ĐVT: {item.unit}
                  {item.maxStock !== undefined ? ` · Tồn kho: ${item.maxStock}` : ''}
                </div>
              </div>
              <div className="qty-controls" style={{ justifyContent: 'center' }}>
                <button
                  type="button"
                  className="qty-btn"
                  onClick={() => setCartItemQuantity(item.productId, item.quantity - 1)}
                >
                  −
                </button>
                <input
                  type="number"
                  min={1}
                  max={item.maxStock}
                  className="pos-qty-input"
                  value={item.quantity}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    if (!Number.isNaN(parsed)) {
                      setCartItemQuantity(item.productId, parsed);
                    }
                  }}
                  aria-label={`Số lượng ${item.name}`}
                />
                <button
                  type="button"
                  className="qty-btn"
                  onClick={() => setCartItemQuantity(item.productId, item.quantity + 1)}
                >
                  +
                </button>
              </div>
              <div className="pos-line-unit-price">{formatNumber(item.price)}</div>
              <div className="pos-line-total">{formatNumber(item.price * item.quantity)}</div>
            </div>
          ))}
        </div>
      )}

      <div className="pos-note-bar">
        <input
          className="pos-note-input"
          value={activeTab.note}
          onChange={(e) => updateActiveTab((tab) => ({ ...tab, note: e.target.value }))}
          placeholder="✎ Ghi chú đơn hàng..."
        />
        {activeTab.cart.length > 0 && (
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: '7px 11px', fontSize: 12 }}
            onClick={() =>
              updateActiveTab((tab) => ({
                ...tab,
                cart: [],
                appliedCode: '',
                voucherCode: '',
              }))
            }
          >
            Xóa giỏ
          </button>
        )}
      </div>
    </div>
  );

  const renderProductGridPanel = () => (
    <div className="pos-grid-panel">
      <div className="pos-grid-toolbar">
        <div className="category-row">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`chip ${selectedCategory === cat ? 'active' : ''}`}
              onClick={() => setSelectedCategory(cat)}
            >
              {cat === 'ALL' ? `Tất cả (${products.length})` : cat}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ padding: '5px 10px', fontSize: 12 }}
          onClick={() => void loadCatalogAndStock()}
        >
          Làm mới kho
        </button>
      </div>

      <div className="product-grid">
        {filteredGridProducts.map((prod) => {
          const stock = prod.stockQuantity ?? 0;
          const outOfStock = stock <= 0;
          const inCartQty = cartQtyByProductId.get(prod.productId) ?? 0;
          return (
            <button
              key={prod.productId}
              type="button"
              className={`product-card ${outOfStock ? 'disabled' : ''} ${
                inCartQty > 0 ? 'in-cart' : ''
              }`}
              onClick={() => addProductToCart(prod)}
            >
              {inCartQty > 0 && <span className="product-cart-pill">{inCartQty}</span>}
              <div>
                <div className="product-sku">
                  <span>{prod.sku}</span>
                  {prod.barcode && <span>#{prod.barcode.slice(-6)}</span>}
                </div>
                <div className="product-name" style={{ marginTop: 3 }}>
                  {prod.name}
                </div>
              </div>
              <div className="product-price-row">
                <span className="product-price">{formatVnd(prod.sellingPrice)}</span>
                <span className={`stock-tag ${outOfStock ? 'out' : prod.isLowStock ? 'low' : ''}`}>
                  {outOfStock ? 'Hết' : `Tồn: ${stock}`}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="pos-shell">
      {/* Topbar Cobalt Blue: Omni-Search Dropdown + Multi-Tab Hóa đơn + Actions */}
      <header className="pos-topbar">
        <div className="pos-topbar-left">
          <div className="pos-omni-wrap" ref={omniWrapRef}>
            <form className="pos-omni-form" onSubmit={handleOmniSubmit}>
              <div className="pos-omni-input-box">
                <span className="pos-omni-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="11" cy="11" r="7" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                </span>
                <input
                  ref={omniInputRef}
                  className="pos-topbar-input"
                  value={omniQuery}
                  onFocus={() => setOmniOpen(true)}
                  onChange={(e) => {
                    setOmniQuery(e.target.value);
                    setOmniOpen(true);
                  }}
                  onKeyDown={handleOmniKeyDown}
                  placeholder={
                    barcodeMode
                      ? 'Quét mã vạch / nhập SKU rồi Enter (F2)...'
                      : 'Tìm hàng hóa (F3) hoặc quét mã vạch...'
                  }
                />
                {omniQuery && (
                  <button
                    type="button"
                    className="pos-omni-clear"
                    onClick={() => setOmniQuery('')}
                    aria-label="Xóa tìm kiếm"
                  >
                    ✕
                  </button>
                )}
              </div>
              <button
                type="button"
                className={`pos-barcode-btn ${barcodeMode ? 'active' : ''}`}
                title="Bật/tắt ưu tiên quét mã vạch (F2)"
                onClick={() => {
                  setBarcodeMode((prev) => !prev);
                  omniInputRef.current?.focus();
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M3 5v14M7 5v14M11 5v14M15 5v14M18 5v14M21 5v14" />
                </svg>
              </button>
            </form>

            {omniOpen && (
              <div className="pos-omni-dropdown" role="listbox">
                {omniSuggestions.length === 0 ? (
                  <div className="pos-omni-empty">
                    Không tìm thấy hàng hóa khớp &quot;{omniQuery}&quot;
                  </div>
                ) : (
                  omniSuggestions.map((prod, idx) => {
                    const stock = prod.stockQuantity ?? 0;
                    const out = stock <= 0;
                    return (
                      <button
                        key={prod.productId}
                        type="button"
                        className={`pos-omni-item ${
                          idx === omniHighlight ? 'highlighted' : ''
                        } ${out ? 'out' : ''}`}
                        onMouseEnter={() => setOmniHighlight(idx)}
                        onClick={() => {
                          addProductToCart(prod);
                          setOmniQuery('');
                          setOmniOpen(false);
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div className="pos-omni-item-name">{prod.name}</div>
                          <div className="pos-omni-item-meta">
                            {prod.sku}
                            {prod.barcode ? ` · ${prod.barcode}` : ''} · {prod.category}
                          </div>
                        </div>
                        <div className="pos-omni-item-right">
                          <div className="pos-omni-item-price">{formatVnd(prod.sellingPrice)}</div>
                          <span className={`stock-tag ${out ? 'out' : prod.isLowStock ? 'low' : ''}`}>
                            {out ? 'Hết hàng' : `Tồn: ${stock} ${prod.unit}`}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Multi-tab hóa đơn song song */}
          <div className="pos-tabs-strip">
            {tabs.map((tab) => {
              const count = tab.cart.reduce((s, i) => s + i.quantity, 0);
              const isActive = tab.id === activeTab.id;
              return (
                <div
                  key={tab.id}
                  role="tab"
                  tabIndex={0}
                  aria-selected={isActive}
                  className={`pos-invoice-tab ${isActive ? 'active' : ''}`}
                  onClick={() => setActiveTabId(tab.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') setActiveTabId(tab.id);
                  }}
                >
                  <span>{tab.label}</span>
                  {count > 0 && <span className="pos-tab-count">{count}</span>}
                  <button
                    type="button"
                    className="pos-tab-close"
                    onClick={(e) => closeTab(tab.id, e)}
                    title={`Đóng ${tab.label}`}
                    aria-label={`Đóng ${tab.label}`}
                  >
                    ×
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              className="pos-tab-add"
              onClick={addNewTab}
              disabled={tabs.length >= MAX_INVOICE_TABS}
              title="Mở thêm hóa đơn song song"
              aria-label="Mở thêm hóa đơn mới"
            >
              +
            </button>
          </div>
        </div>

        <div className="pos-topbar-right">
          {isAdmin ? (
            <select
              className="pos-store-select"
              value={activeStoreId}
              onChange={(e) => {
                setActiveStoreId(e.target.value);
                setTabs([createInvoiceTab(1)]);
                nextTabNumberRef.current = 2;
              }}
              aria-label="Chọn chi nhánh bán hàng"
            >
              {stores.length > 0 ? (
                stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.id})
                  </option>
                ))
              ) : (
                <option value={activeStoreId}>Chi nhánh {activeStoreId}</option>
              )}
            </select>
          ) : (
            <span className="pos-store-pill">{currentStoreName}</span>
          )}

          {canManage && (
            <Link to="/admin/reports" className="pos-top-btn" title="Về trang Quản trị & Kho">
              Quản trị
            </Link>
          )}

          <Link to="/notifications" className="pos-top-btn" title="Thông báo">
            Thông báo
            {unreadCount > 0 && (
              <span
                style={{
                  background: '#ef4444',
                  color: '#fff',
                  borderRadius: 999,
                  padding: '0 6px',
                  fontSize: 11,
                  fontWeight: 700,
                }}
              >
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </Link>

          <button type="button" className="pos-top-btn" onClick={openOrdersHistory}>
            Đơn gần đây
          </button>

          <span className="pos-store-pill" title={user?.email}>
            {user?.fullName}
          </span>

          <button type="button" className="pos-top-btn danger" onClick={() => void handleLogout()}>
            Thoát ca
          </button>
        </div>
      </header>

      {toast && (
        <div
          className={`toast-banner ${toast.type === 'ok' ? 'toast-ok' : 'toast-error'}`}
          onClick={() => setToast(null)}
          style={{ cursor: 'pointer' }}
        >
          <span>{toast.text}</span>
          <span style={{ opacity: 0.7 }}>✕</span>
        </div>
      )}

      {/* Vùng làm việc 2 cột: Trái Hybrid (Bảng hóa đơn / Lưới sản phẩm / Chia đôi) · Phải Thanh toán */}
      <main className="pos-main">
        <section className="pos-left-workspace">
          {workspaceMode === 'FAST' && renderInvoiceBoard()}
          {workspaceMode === 'GRID' && renderProductGridPanel()}
          {workspaceMode === 'SPLIT' && (
            <>
              <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                {renderInvoiceBoard()}
              </div>
              <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                {renderProductGridPanel()}
              </div>
            </>
          )}
        </section>

        {/* Cột phải: Khách hàng, Tóm tắt, Khung Thanh toán KiotViet */}
        <aside className="pos-cart-pane">
          <div className="pos-checkout-top">
            <div className="pos-meta-strip">
              <span>
                <strong style={{ color: 'var(--text)' }}>{user?.fullName}</strong> · {currentStoreName}
              </span>
              <span>{clockText}</span>
            </div>

            <form className="loyalty-search-row" onSubmit={handleLookupCustomer}>
              <input
                ref={customerInputRef}
                className="input"
                value={activeTab.customerQuery}
                onChange={(e) =>
                  updateActiveTab((tab) => ({ ...tab, customerQuery: e.target.value }))
                }
                placeholder="Tìm khách hàng SĐT / QR (F4)..."
              />
              <button type="submit" className="btn btn-secondary">
                Tìm
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setNewCustomerModalOpen(true)}
                title="Đăng ký khách hàng thân thiết mới"
              >
                +
              </button>
            </form>

            {activeTab.customer && (
              <div className="customer-card">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 6,
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <strong>{activeTab.customer.fullName}</strong>{' '}
                    <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                      ({activeTab.customer.phone})
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                    <span className={`tier-badge tier-${activeTab.customer.tier}`}>
                      {activeTab.customer.tier}
                    </span>
                    <span style={{ fontSize: 12, color: 'var(--brand)', fontWeight: 700 }}>
                      {activeTab.customer.currentPoints} điểm
                    </span>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="chip" onClick={openPointsHistory}>
                    Lịch sử điểm
                  </button>
                  <button
                    type="button"
                    className="chip"
                    onClick={() => setRedeemModalOpen(true)}
                  >
                    Đổi điểm
                  </button>
                  <button
                    type="button"
                    className="chip"
                    onClick={() =>
                      updateActiveTab((tab) => ({
                        ...tab,
                        customer: null,
                        customerVouchers: [],
                        customerQuery: '',
                      }))
                    }
                  >
                    Bỏ chọn
                  </button>
                </div>

                {activeTab.customerVouchers.length > 0 && (
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 11, color: 'var(--muted)', alignSelf: 'center' }}>
                      Voucher:
                    </span>
                    {activeTab.customerVouchers.map((v) => (
                      <button
                        key={v.voucherId}
                        type="button"
                        className={`chip ${activeTab.appliedCode === v.code ? 'active' : ''}`}
                        onClick={() =>
                          updateActiveTab((tab) => ({
                            ...tab,
                            voucherCode: v.code,
                            appliedCode: v.code,
                          }))
                        }
                      >
                        {v.code}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Mã giảm giá / khuyến mãi */}
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="input"
                value={activeTab.voucherCode}
                onChange={(e) =>
                  updateActiveTab((tab) => ({
                    ...tab,
                    voucherCode: e.target.value.toUpperCase(),
                  }))
                }
                placeholder="Nhập mã giảm giá / Voucher..."
              />
              <button
                type="button"
                className="btn btn-secondary"
                disabled={activeTab.cart.length === 0}
                onClick={() =>
                  updateActiveTab((tab) => ({
                    ...tab,
                    appliedCode: tab.voucherCode.trim().toUpperCase(),
                  }))
                }
              >
                Áp mã
              </button>
              {activeTab.appliedCode && (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() =>
                    updateActiveTab((tab) => ({ ...tab, appliedCode: '', voucherCode: '' }))
                  }
                >
                  Gỡ
                </button>
              )}
            </div>

            {promotions.length > 0 && (
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {promotions.slice(0, 4).map((p) => (
                  <button
                    key={p.promotionId}
                    type="button"
                    className={`chip ${activeTab.appliedCode === p.code ? 'active' : ''}`}
                    onClick={() =>
                      updateActiveTab((tab) => ({
                        ...tab,
                        voucherCode: p.code,
                        appliedCode: tab.cart.length > 0 ? p.code : tab.appliedCode,
                      }))
                    }
                    title={p.name}
                  >
                    {p.code}
                  </button>
                ))}
              </div>
            )}

            {/* Tóm tắt tiền hàng giống KiotViet */}
            <div className="pos-summary-block">
              <div className="summary-line">
                <span>
                  Tổng tiền hàng{' '}
                  <span className="admin-badge info" style={{ marginLeft: 4 }}>
                    {totalQuantity}
                  </span>{' '}
                  {previewLoading ? '(đang tính...)' : ''}
                </span>
                <strong>{formatNumber(displaySubtotal)}</strong>
              </div>
              <div className="summary-line">
                <span>
                  Giảm giá {preview?.appliedVoucher ? `(${preview.appliedVoucher.code})` : ''}
                </span>
                <strong style={{ color: displayDiscount > 0 ? 'var(--warning)' : undefined }}>
                  {displayDiscount > 0 ? `−${formatNumber(displayDiscount)}` : '0'}
                </strong>
              </div>
              <div className="summary-line">
                <span>Điểm thưởng dự kiến</span>
                <strong style={{ color: 'var(--brand)' }}>+{displayPoints} điểm</strong>
              </div>
              <div className="summary-total">
                <span>Khách cần trả</span>
                <span className="summary-total-amount">{formatNumber(displayTotal)}</span>
              </div>
            </div>

            {/* Thẻ Khách thanh toán nền trắng nổi bật */}
            <div className="payment-card">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <strong style={{ fontSize: 13.5 }}>Khách thanh toán</strong>
                {activeTab.paymentMethod === 'CASH' ? (
                  <input
                    className="input"
                    style={{
                      width: 155,
                      textAlign: 'right',
                      fontWeight: 700,
                      fontSize: 15,
                      padding: '6px 10px',
                    }}
                    value={activeTab.cashTendered}
                    onChange={(e) =>
                      updateActiveTab((tab) => ({ ...tab, cashTendered: e.target.value }))
                    }
                    placeholder={formatNumber(displayTotal)}
                  />
                ) : (
                  <strong style={{ color: 'var(--brand)', fontSize: 16 }}>
                    {formatNumber(displayTotal)}
                  </strong>
                )}
              </div>

              <div className="payment-methods">
                {(['CASH', 'TRANSFER', 'CARD', 'QR'] as PaymentMethod[]).map((pm) => (
                  <label key={pm} className="payment-radio">
                    <input
                      type="radio"
                      name={`pos-pm-${activeTab.id}`}
                      checked={activeTab.paymentMethod === pm}
                      onChange={() =>
                        updateActiveTab((tab) => ({ ...tab, paymentMethod: pm }))
                      }
                    />
                    {PAYMENT_LABELS[pm]}
                  </label>
                ))}
              </div>

              {activeTab.paymentMethod === 'CASH' && (
                <>
                  <div className="quick-cash-row">
                    {quickCashOptions.map((amount) => (
                      <button
                        key={amount}
                        type="button"
                        className="quick-cash-pill"
                        onClick={() =>
                          updateActiveTab((tab) => ({ ...tab, cashTendered: String(amount) }))
                        }
                      >
                        {formatNumber(amount)}
                      </button>
                    ))}
                  </div>
                  <div className="summary-line" style={{ marginBottom: 0 }}>
                    <span>Tiền thừa trả khách</span>
                    <strong style={{ fontSize: 15, color: 'var(--text)' }}>
                      {formatNumber(cashChange)}
                    </strong>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="pos-checkout-footer">
            <div className="checkout-actions-row">
              <button
                type="button"
                className="btn btn-slate"
                style={{ padding: '13px 10px', fontSize: 14 }}
                onClick={openOrdersHistory}
              >
                IN
              </button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ padding: '13px', fontSize: 15.5, fontWeight: 800, letterSpacing: '0.03em' }}
                disabled={activeTab.cart.length === 0 || submitting || previewLoading}
                onClick={() => void handleCheckout()}
              >
                {submitting ? 'ĐANG TẠO ĐƠN...' : 'THANH TOÁN'}
              </button>
            </div>
          </div>
        </aside>
      </main>

      {/* Thanh đáy kiểu KiotViet: Chuyển chế độ Bán nhanh / Chọn danh mục / Chia đôi + Heartbeat */}
      <footer className="pos-footer">
        <div className="pos-mode-tabs">
          <button
            type="button"
            className={`pos-mode-tab ${workspaceMode === 'FAST' ? 'active' : ''}`}
            onClick={() => setWorkspaceMode('FAST')}
          >
            ⚡ Bán nhanh (Bảng hóa đơn)
          </button>
          <button
            type="button"
            className={`pos-mode-tab ${workspaceMode === 'GRID' ? 'active' : ''}`}
            onClick={() => setWorkspaceMode('GRID')}
          >
            ⊞ Chọn theo danh mục
          </button>
          <button
            type="button"
            className={`pos-mode-tab ${workspaceMode === 'SPLIT' ? 'active' : ''}`}
            onClick={() => setWorkspaceMode('SPLIT')}
          >
            ◫ Chia đôi (Giỏ + Danh mục)
          </button>
        </div>

        <div className="pos-footer-right">
          <span style={{ display: 'none' }} aria-hidden="true" />
          <span className="heartbeat-pill" title="POST /api/v1/auth/heartbeat tự động mỗi 5 phút">
            <span className="pulse-dot" />
            Trong ca ·{' '}
            {lastHeartbeatAt ? new Date(lastHeartbeatAt).toLocaleTimeString('vi-VN') : 'Active'}
          </span>
          <span>[F2] Mã vạch · [F3] Tìm hàng · [F4] Khách · [F9] Thanh toán</span>
        </div>
      </footer>

      {/* Modal: Lịch sử đơn hàng tại quầy & In / Hủy đơn hoàn kho */}
      {ordersModalOpen && (
        <div className="modal-backdrop" onClick={() => setOrdersModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Lịch sử đơn hàng — {currentStoreName}</h3>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setOrdersModalOpen(false)}
              >
                Đóng
              </button>
            </div>

            {recentOrders.length === 0 ? (
              <p style={{ color: 'var(--muted)' }}>Chưa có đơn hàng nào.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {recentOrders.map((ord) => (
                  <div
                    key={ord.orderId}
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      border: '1px solid var(--border)',
                      background: 'var(--panel-alt)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span>{ord.code}</span>
                        <span
                          className={`admin-badge ${
                            ord.status === 'COMPLETED'
                              ? ''
                              : ord.status === 'CANCELLED'
                                ? 'danger'
                                : 'warning'
                          }`}
                        >
                          {ord.status}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>
                        {new Date(ord.createdAt).toLocaleString('vi-VN')} · Thu ngân:{' '}
                        {ord.cashierName} · Khách: {ord.customerName || 'Khách lẻ'}
                      </div>
                      {ord.cancelReason && (
                        <div style={{ fontSize: 12, color: 'var(--danger)', marginTop: 2 }}>
                          Lý do hủy: {ord.cancelReason}
                        </div>
                      )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <strong style={{ color: 'var(--brand)', marginRight: 6 }}>
                        {formatVnd(ord.totalAmount)}
                      </strong>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() =>
                          navigate(`/pos/receipt/${encodeURIComponent(ord.orderId)}`)
                        }
                      >
                        In hóa đơn
                      </button>
                      {ord.status !== 'CANCELLED' && (
                        <button
                          type="button"
                          className="btn btn-danger"
                          disabled={cancellingId === ord.orderId}
                          onClick={() => void handleCancelOrder(ord)}
                        >
                          {cancellingId === ord.orderId ? 'Đang hoàn kho...' : 'Hủy & Hoàn kho'}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Lịch sử điểm khách hàng */}
      {pointsModalOpen && activeTab.customer && (
        <div className="modal-backdrop" onClick={() => setPointsModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Lịch sử điểm tích lũy — {activeTab.customer.fullName}</h3>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setPointsModalOpen(false)}
              >
                Đóng
              </button>
            </div>

            {pointsError && <div className="admin-banner error">{pointsError}</div>}

            {pointsLoading ? (
              <div className="admin-empty">Đang tải lịch sử điểm...</div>
            ) : pointsData ? (
              <>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: 10,
                    marginBottom: 14,
                  }}
                >
                  <div className="report-card" style={{ padding: 12 }}>
                    <div className="label">Hạng thẻ</div>
                    <div className="value" style={{ fontSize: 18 }}>
                      {pointsData.tier}
                    </div>
                  </div>
                  <div className="report-card accent-green" style={{ padding: 12 }}>
                    <div className="label">Điểm hiện tại</div>
                    <div className="value" style={{ fontSize: 18 }}>
                      {pointsData.currentPoints.toLocaleString('vi-VN')}
                    </div>
                  </div>
                  <div className="report-card accent-cyan" style={{ padding: 12 }}>
                    <div className="label">Tổng điểm tích lũy</div>
                    <div className="value" style={{ fontSize: 18 }}>
                      {pointsData.lifetimePoints.toLocaleString('vi-VN')}
                    </div>
                  </div>
                </div>

                {pointsData.history.length === 0 ? (
                  <div className="admin-empty">Khách hàng chưa có giao dịch điểm nào.</div>
                ) : (
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Thời gian</th>
                          <th>Loại</th>
                          <th>Biến động</th>
                          <th>Số dư sau</th>
                          <th>Đơn hàng</th>
                          <th>Mô tả</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pointsData.history.map((tx) => (
                          <tr key={tx.transactionId}>
                            <td>{new Date(tx.createdAt).toLocaleString('vi-VN')}</td>
                            <td>
                              <span
                                className={`admin-badge ${tx.points >= 0 ? '' : 'warning'}`}
                              >
                                {tx.type}
                              </span>
                            </td>
                            <td
                              style={{
                                fontWeight: 700,
                                color: tx.points >= 0 ? 'var(--success)' : 'var(--danger)',
                              }}
                            >
                              {tx.points >= 0 ? `+${tx.points}` : tx.points}
                            </td>
                            <td>{tx.balanceAfter.toLocaleString('vi-VN')}</td>
                            <td>{tx.orderId ?? '—'}</td>
                            <td>{tx.description ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {pointsTotalPages > 1 && (
                  <div className="inventory-pager">
                    <span>
                      Tổng {pointsData.meta.total} giao dịch · Trang {pointsData.meta.page}/
                      {pointsTotalPages}
                    </span>
                    <div className="admin-actions">
                      <button
                        type="button"
                        className="admin-btn small"
                        disabled={pointsLoading || pointsData.meta.page <= 1}
                        onClick={() =>
                          void loadPointsHistory(
                            activeTab.customer!.customerId,
                            pointsData.meta.page - 1
                          )
                        }
                      >
                        ← Trang trước
                      </button>
                      <button
                        type="button"
                        className="admin-btn small"
                        disabled={pointsLoading || pointsData.meta.page >= pointsTotalPages}
                        onClick={() =>
                          void loadPointsHistory(
                            activeTab.customer!.customerId,
                            pointsData.meta.page + 1
                          )
                        }
                      >
                        Trang sau →
                      </button>
                    </div>
                  </div>
                )}
              </>
            ) : null}
          </div>
        </div>
      )}

      {/* Modal: Đăng ký khách hàng thân thiết mới */}
      {newCustomerModalOpen && (
        <div className="modal-backdrop" onClick={() => setNewCustomerModalOpen(false)}>
          <div
            className="modal-card"
            style={{ maxWidth: 420 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3>Đăng ký thẻ khách hàng thân thiết</h3>
            </div>
            <form onSubmit={handleRegisterCustomer}>
              <div className="field">
                <label>Họ tên khách hàng</label>
                <input
                  className="input"
                  value={newCusName}
                  onChange={(e) => setNewCusName(e.target.value)}
                  placeholder="Nguyễn Văn A"
                  required
                />
              </div>
              <div className="field">
                <label>Số điện thoại</label>
                <input
                  className="input"
                  value={newCusPhone}
                  onChange={(e) => setNewCusPhone(e.target.value)}
                  placeholder="0901234567"
                  required
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setNewCustomerModalOpen(false)}
                >
                  Hủy
                </button>
                <button type="submit" className="btn btn-primary">
                  Tạo thẻ thành viên
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Đổi điểm lấy Voucher */}
      {redeemModalOpen && activeTab.customer && (
        <div className="modal-backdrop" onClick={() => setRedeemModalOpen(false)}>
          <div
            className="modal-card"
            style={{ maxWidth: 520 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3>
                Đổi điểm lấy Voucher ({activeTab.customer.fullName} ·{' '}
                {activeTab.customer.currentPoints} điểm)
              </h3>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setRedeemModalOpen(false)}
              >
                Đóng
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {promotions.filter((p) => p.pointsCost > 0).length === 0 ? (
                <div className="admin-empty">Chưa có chương trình đổi điểm nào đang mở.</div>
              ) : (
                promotions
                  .filter((p) => p.pointsCost > 0)
                  .map((p) => {
                    const enough = activeTab.customer!.currentPoints >= p.pointsCost;
                    return (
                      <div
                        key={p.promotionId}
                        style={{
                          padding: 12,
                          borderRadius: 10,
                          border: '1px solid var(--border)',
                          background: 'var(--panel-alt)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 700 }}>{p.name}</div>
                          <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                            Cần: <strong>{p.pointsCost} điểm</strong> · Đơn tối thiểu{' '}
                            {formatVnd(p.minOrderAmount)}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={!enough}
                          onClick={() => void handleRedeemPromotion(p)}
                        >
                          Đổi {p.pointsCost} điểm
                        </button>
                      </div>
                    );
                  })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
