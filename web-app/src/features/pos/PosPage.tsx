import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { generateIdempotencyKey } from '../../services/apiClient';
import { posApi } from './posApi';
import type {
  CartItem,
  LoyaltyCustomer,
  LoyaltyPromotion,
  LoyaltyVoucher,
  OrderPreviewResult,
  PaymentMethod,
  PosOrder,
  PosProduct,
} from './types';

const formatVnd = (amount: number) => `${Math.round(amount).toLocaleString('vi-VN')}đ`;

const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Tiền mặt',
  QR: 'Quét QR',
  CARD: 'Thẻ',
  TRANSFER: 'Chuyển khoản',
};

export const PosPage: React.FC = () => {
  const { user, lastHeartbeatAt, activeStoreId, setActiveStoreId, logout } = useAuth();
  const navigate = useNavigate();

  const barcodeInputRef = useRef<HTMLInputElement>(null);
  const customerInputRef = useRef<HTMLInputElement>(null);

  const [products, setProducts] = useState<PosProduct[]>([]);
  const [promotions, setPromotions] = useState<LoyaltyPromotion[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [searchKeyword, setSearchKeyword] = useState<string>('');
  const [barcodeText, setBarcodeText] = useState<string>('');

  const [cart, setCart] = useState<CartItem[]>([]);
  const [customerQuery, setCustomerQuery] = useState<string>('');
  const [customer, setCustomer] = useState<LoyaltyCustomer | null>(null);
  const [customerVouchers, setCustomerVouchers] = useState<LoyaltyVoucher[]>([]);
  const [voucherCode, setVoucherCode] = useState<string>('');
  const [appliedCode, setAppliedCode] = useState<string>('');

  const [preview, setPreview] = useState<OrderPreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [cashTendered, setCashTendered] = useState<string>('');
  const [checkoutIdemKey, setCheckoutIdemKey] = useState<string>(() =>
    generateIdempotencyKey('ord')
  );
  const [submitting, setSubmitting] = useState(false);

  const [toast, setToast] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  // Modal lịch sử đơn & hủy đơn
  const [ordersModalOpen, setOrdersModalOpen] = useState(false);
  const [recentOrders, setRecentOrders] = useState<PosOrder[]>([]);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // Modal tạo khách hàng mới / đổi điểm voucher
  const [newCustomerModalOpen, setNewCustomerModalOpen] = useState(false);
  const [newCusName, setNewCusName] = useState('');
  const [newCusPhone, setNewCusPhone] = useState('');
  const [redeemModalOpen, setRedeemModalOpen] = useState(false);

  const notify = (type: 'ok' | 'error', text: string) => {
    setToast({ type, text });
  };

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
    loadCatalogAndStock();
  }, [loadCatalogAndStock]);

  // Mỗi khi giỏ hàng / voucher / khách hàng thay đổi -> tạo Idempotency-Key mới cho phiên thanh toán và gọi preview
  useEffect(() => {
    setCheckoutIdemKey(generateIdempotencyKey('ord'));
    if (cart.length === 0) {
      setPreview(null);
      return;
    }

    let cancelled = false;
    setPreviewLoading(true);
    posApi
      .previewOrder({
        items: cart.map((item) => ({ productId: item.productId, quantity: item.quantity })),
        customerId: customer?.customerId ?? null,
        voucherCode: appliedCode || null,
      })
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch((err) => {
        if (!cancelled) {
          notify('error', err instanceof Error ? err.message : 'Lỗi tính trước đơn hàng.');
          if (appliedCode) setAppliedCode('');
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [cart, customer?.customerId, appliedCode]);

  const addProductToCart = useCallback((prod: PosProduct) => {
    const maxStock = prod.stockQuantity ?? 9999;
    if (maxStock <= 0) {
      notify('error', `Sản phẩm "${prod.name}" đã hết hàng tại chi nhánh này.`);
      return;
    }
    setCart((prev) => {
      const existing = prev.find((c) => c.productId === prod.productId);
      if (existing) {
        if (existing.quantity + 1 > maxStock) {
          notify('error', `Tồn kho "${prod.name}" chỉ còn ${maxStock} ${prod.unit}.`);
          return prev;
        }
        return prev.map((c) =>
          c.productId === prod.productId ? { ...c, quantity: c.quantity + 1 } : c
        );
      }
      return [
        ...prev,
        {
          productId: prod.productId,
          sku: prod.sku,
          name: prod.name,
          unit: prod.unit,
          price: prod.sellingPrice,
          quantity: 1,
          maxStock,
        },
      ];
    });
  }, []);

  const handleScanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = barcodeText.trim();
    if (!code) return;

    try {
      const scanned = await posApi.scanBarcode(code);
      const localMatch = products.find((p) => p.sku === scanned.sku);
      addProductToCart(localMatch ?? { ...scanned, stockQuantity: 99 });
      setBarcodeText('');
      notify('ok', `Đã quét: ${scanned.name} (${formatVnd(scanned.sellingPrice)})`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Không tìm thấy mã barcode.');
    }
  };

  const handleLookupCustomer = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!customerQuery.trim()) return;
    try {
      const found = await posApi.lookupCustomer(customerQuery.trim());
      setCustomer(found);
      const vouchers = await posApi.listCustomerVouchers(found.customerId).catch(() => []);
      setCustomerVouchers(vouchers);
      notify('ok', `Khách hàng: ${found.fullName} · Hạng ${found.tier} (${found.currentPoints} điểm)`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Không tìm thấy khách hàng.');
    }
  };

  const handleRegisterCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await posApi.registerCustomer({
        fullName: newCusName,
        phone: newCusPhone,
      });
      setCustomer(created);
      setCustomerVouchers([]);
      setNewCustomerModalOpen(false);
      setNewCusName('');
      setNewCusPhone('');
      notify('ok', `Đã tạo thẻ thành viên mới cho ${created.fullName} (${created.qrCode}).`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Không đăng ký được khách hàng.');
    }
  };

  const handleRedeemPromotion = async (promo: LoyaltyPromotion) => {
    if (!customer) return;
    try {
      const res = await posApi.redeemVoucher(
        customer.customerId,
        promo.promotionId,
        generateIdempotencyKey('rdm')
      );
      setCustomer({ ...customer, currentPoints: res.remainingPoints });
      const vouchers = await posApi.listCustomerVouchers(customer.customerId);
      setCustomerVouchers(vouchers);
      setVoucherCode(res.voucher.code);
      setAppliedCode(res.voucher.code);
      setRedeemModalOpen(false);
      notify('ok', `Đã đổi điểm thành công! Áp dụng ngay voucher ${res.voucher.code}.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Không đổi được điểm.');
    }
  };

  const updateCartQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.productId !== productId) return item;
          const next = item.quantity + delta;
          if (next <= 0) return null;
          if (item.maxStock !== undefined && next > item.maxStock) {
            notify('error', `Tồn kho chỉ còn ${item.maxStock} ${item.unit}.`);
            return item;
          }
          return { ...item, quantity: next };
        })
        .filter((x): x is CartItem => x !== null)
    );
  };

  const localSubtotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.price * item.quantity, 0),
    [cart]
  );
  const displaySubtotal = preview?.subtotal ?? localSubtotal;
  const displayDiscount = preview?.discountAmount ?? 0;
  const displayTotal = preview?.totalAmount ?? Math.max(0, localSubtotal - displayDiscount);
  const displayPoints =
    preview?.estimatedPoints ?? (customer ? Math.floor(displayTotal / 10000) : 0);

  const cashGiven = Number(cashTendered.replace(/[^\d]/g, '')) || 0;
  const cashChange = paymentMethod === 'CASH' && cashGiven > displayTotal ? cashGiven - displayTotal : 0;

  const handleCheckout = useCallback(async () => {
    if (cart.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const created = await posApi.checkoutOrder(
        {
          items: cart.map((i) => ({ productId: i.productId, quantity: i.quantity })),
          customerId: customer?.customerId ?? null,
          voucherCode: appliedCode || null,
          paymentMethod,
        },
        checkoutIdemKey,
        user?.role === 'ADMIN' ? activeStoreId : undefined
      );
      setCart([]);
      setVoucherCode('');
      setAppliedCode('');
      setCashTendered('');
      navigate(`/pos/receipt/${encodeURIComponent(created.orderId)}`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Thanh toán thất bại.');
    } finally {
      setSubmitting(false);
    }
  }, [
    cart,
    submitting,
    customer?.customerId,
    appliedCode,
    paymentMethod,
    checkoutIdemKey,
    user?.role,
    activeStoreId,
    navigate,
  ]);

  // Phím tắt cho thu ngân (NFR-08): F2 Quét mã, F4 Khách hàng, F9 Thanh toán
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        barcodeInputRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        customerInputRef.current?.focus();
      } else if (e.key === 'F9') {
        e.preventDefault();
        handleCheckout();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleCheckout]);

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

  const categories = useMemo(() => {
    const set = new Set(products.map((p) => p.category));
    return ['ALL', ...Array.from(set)];
  }, [products]);

  const filteredProducts = useMemo(() => {
    const kw = searchKeyword.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategory !== 'ALL' && p.category !== selectedCategory) return false;
      if (!kw) return true;
      return (
        p.name.toLowerCase().includes(kw) ||
        p.sku.toLowerCase().includes(kw) ||
        (p.barcode && p.barcode.toLowerCase().includes(kw))
      );
    });
  }, [products, selectedCategory, searchKeyword]);

  return (
    <div className="pos-shell">
      <header className="pos-topbar">
        <div className="pos-brand">
          <span className="pos-brand-logo">POS v1</span>
          <div>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Quầy Bán Hàng & Khuyến Mãi</div>
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
              Thu ngân: <strong>{user?.fullName}</strong> ({user?.role}) · Chi nhánh:{' '}
              {user?.role === 'ADMIN' ? (
                <select
                  value={activeStoreId}
                  onChange={(e) => setActiveStoreId(e.target.value)}
                  style={{
                    background: '#0b1220',
                    color: '#34d399',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: '2px 6px',
                  }}
                >
                  <option value="b1">Chi nhánh Quận 1 (b1)</option>
                  <option value="b2">Chi nhánh Quận 3 (b2)</option>
                  <option value="b3">Chi nhánh Thủ Đức (b3)</option>
                </select>
              ) : (
                <strong>{user?.storeName || activeStoreId}</strong>
              )}
            </div>
          </div>
        </div>

        <div className="pos-topbar-right">
          <span className="heartbeat-pill" title="POST /api/v1/auth/heartbeat tự động mỗi 5 phút">
            <span className="pulse-dot" />
            Trong ca · Heartbeat{' '}
            {lastHeartbeatAt ? new Date(lastHeartbeatAt).toLocaleTimeString('vi-VN') : 'Active'}
          </span>
          <button type="button" className="btn btn-secondary" onClick={openOrdersHistory}>
            Đơn gần đây / Hủy đơn
          </button>
          <button type="button" className="btn btn-danger" onClick={logout}>
            Kết thúc ca
          </button>
        </div>
      </header>

      {toast && (
        <div
          className={`toast-banner ${toast.type === 'ok' ? 'toast-ok' : 'toast-error'}`}
          onClick={() => setToast(null)}
          style={{ cursor: 'pointer' }}
        >
          {toast.text} <span style={{ float: 'right', opacity: 0.7 }}>✕</span>
        </div>
      )}

      <main className="pos-main">
        {/* Cột trái: Quét mã vạch & Danh mục hàng hóa */}
        <section className="pos-catalog-pane">
          <div className="scanner-bar">
            <form onSubmit={handleScanSubmit} style={{ display: 'flex', gap: 6 }}>
              <input
                ref={barcodeInputRef}
                className="input"
                value={barcodeText}
                onChange={(e) => setBarcodeText(e.target.value)}
                placeholder="[F2] Quét barcode hoặc nhập SKU (VD: 8935049500110, SP-001)..."
              />
              <button type="submit" className="btn btn-primary">
                Quét
              </button>
            </form>
            <input
              className="input"
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              placeholder="Tìm nhanh theo tên hàng..."
            />
            <button type="button" className="btn btn-secondary" onClick={loadCatalogAndStock}>
              Làm mới kho
            </button>
          </div>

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

          <div className="product-grid">
            {filteredProducts.map((prod) => {
              const stock = prod.stockQuantity ?? 0;
              const outOfStock = stock <= 0;
              return (
                <button
                  key={prod.productId}
                  type="button"
                  className={`product-card ${outOfStock ? 'disabled' : ''}`}
                  onClick={() => addProductToCart(prod)}
                >
                  <div>
                    <div className="product-sku">
                      <span>{prod.sku}</span>
                      {prod.barcode && <span>#{prod.barcode.slice(-6)}</span>}
                    </div>
                    <div className="product-name" style={{ marginTop: 4 }}>
                      {prod.name}
                    </div>
                  </div>
                  <div className="product-price-row">
                    <span className="product-price">{formatVnd(prod.sellingPrice)}</span>
                    <span
                      className={`stock-tag ${outOfStock ? 'out' : prod.isLowStock ? 'low' : ''}`}
                    >
                      {outOfStock ? 'Hết hàng' : `Tồn: ${stock}`}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Cột phải: Khách hàng Loyalty, Giỏ hàng & Thanh toán */}
        <aside className="pos-cart-pane">
          <div className="loyalty-box">
            <form className="loyalty-search-row" onSubmit={handleLookupCustomer}>
              <input
                ref={customerInputRef}
                className="input"
                value={customerQuery}
                onChange={(e) => setCustomerQuery(e.target.value)}
                placeholder="[F4] SĐT hoặc QR khách (VD: 0912888777, QR-CUS-558)"
              />
              <button type="submit" className="btn btn-secondary">
                Tra cứu
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setNewCustomerModalOpen(true)}
                title="Đăng ký khách hàng thân thiết mới"
              >
                + Khách mới
              </button>
            </form>

            {customer && (
              <div className="customer-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <strong>{customer.fullName}</strong>{' '}
                    <span style={{ fontSize: 12, color: 'var(--muted)' }}>({customer.phone})</span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span className={`tier-badge tier-${customer.tier}`}>{customer.tier}</span>
                    <span style={{ fontSize: 12, color: '#34d399', fontWeight: 700 }}>
                      {customer.currentPoints} điểm
                    </span>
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
                      onClick={() => {
                        setCustomer(null);
                        setCustomerVouchers([]);
                        setCustomerQuery('');
                      }}
                    >
                      Bỏ chọn
                    </button>
                  </div>
                </div>

                {customerVouchers.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                    <span style={{ fontSize: 11, color: 'var(--muted)', alignSelf: 'center' }}>
                      Voucher của khách:
                    </span>
                    {customerVouchers.map((v) => (
                      <button
                        key={v.voucherId}
                        type="button"
                        className={`chip ${appliedCode === v.code ? 'active' : ''}`}
                        onClick={() => {
                          setVoucherCode(v.code);
                          setAppliedCode(v.code);
                        }}
                      >
                        {v.code} ({v.title})
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="cart-list">
            {cart.length === 0 ? (
              <div className="cart-empty">
                Chưa có sản phẩm trong giỏ.
                <br />
                Quét mã barcode [F2] hoặc bấm vào sản phẩm bên trái để thêm.
              </div>
            ) : (
              <>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 12,
                    color: 'var(--muted)',
                    marginBottom: 6,
                  }}
                >
                  <span>Giỏ hàng ({cart.reduce((s, i) => s + i.quantity, 0)} món)</span>
                  <button
                    type="button"
                    className="chip"
                    onClick={() => {
                      setCart([]);
                      setAppliedCode('');
                      setVoucherCode('');
                    }}
                  >
                    Xóa toàn bộ giỏ
                  </button>
                </div>

                {cart.map((item) => (
                  <div key={item.productId} className="cart-row">
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{item.name}</div>
                      <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                        {item.sku} · {formatVnd(item.price)} / {item.unit}
                      </div>
                    </div>
                    <div className="qty-controls">
                      <button
                        type="button"
                        className="qty-btn"
                        onClick={() => updateCartQty(item.productId, -1)}
                      >
                        −
                      </button>
                      <span style={{ minWidth: 24, textAlign: 'center', fontWeight: 700 }}>
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        className="qty-btn"
                        onClick={() => updateCartQty(item.productId, 1)}
                      >
                        +
                      </button>
                    </div>
                    <div style={{ fontWeight: 700, minWidth: 85, textAlign: 'right' }}>
                      {formatVnd(item.price * item.quantity)}
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>

          <div className="checkout-box">
            {/* Mã giảm giá / khuyến mãi */}
            <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
              <input
                className="input"
                value={voucherCode}
                onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                placeholder="Nhập mã voucher / KM (VD: GIAM10K, GIAM20K, SALE10)"
              />
              <button
                type="button"
                className="btn btn-secondary"
                disabled={cart.length === 0}
                onClick={() => setAppliedCode(voucherCode.trim().toUpperCase())}
              >
                Áp mã
              </button>
              {appliedCode && (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => {
                    setAppliedCode('');
                    setVoucherCode('');
                  }}
                >
                  Gỡ
                </button>
              )}
            </div>

            {promotions.length > 0 && (
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 10 }}>
                {promotions.map((p) => (
                  <button
                    key={p.promotionId}
                    type="button"
                    className={`chip ${appliedCode === p.code ? 'active' : ''}`}
                    onClick={() => {
                      setVoucherCode(p.code);
                      if (cart.length > 0) setAppliedCode(p.code);
                    }}
                    title={p.name}
                  >
                    {p.code} (đơn ≥ {formatVnd(p.minOrderAmount)})
                  </button>
                ))}
              </div>
            )}

            <div className="summary-line">
              <span>Tạm tính {previewLoading ? '(đang đối soát giá Catalog...)' : ''}</span>
              <span>{formatVnd(displaySubtotal)}</span>
            </div>
            <div className="summary-line">
              <span>
                Giảm giá {preview?.appliedVoucher ? `(${preview.appliedVoucher.code})` : ''}
              </span>
              <span style={{ color: displayDiscount > 0 ? '#f59e0b' : undefined }}>
                −{formatVnd(displayDiscount)}
              </span>
            </div>
            <div className="summary-line">
              <span>Điểm thưởng cộng qua RabbitMQ</span>
              <span style={{ color: '#38bdf8' }}>+{displayPoints} điểm</span>
            </div>
            <div className="summary-total">
              <span>TỔNG THANH TOÁN</span>
              <span>{formatVnd(displayTotal)}</span>
            </div>

            <div className="payment-methods">
              {(['CASH', 'QR', 'CARD', 'TRANSFER'] as PaymentMethod[]).map((pm) => (
                <button
                  key={pm}
                  type="button"
                  className={`chip ${paymentMethod === pm ? 'active' : ''}`}
                  style={{ padding: '7px 6px', fontWeight: 600 }}
                  onClick={() => setPaymentMethod(pm)}
                >
                  {PAYMENT_LABELS[pm]}
                </button>
              ))}
            </div>

            {paymentMethod === 'CASH' && cart.length > 0 && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
                <input
                  className="input"
                  value={cashTendered}
                  onChange={(e) => setCashTendered(e.target.value)}
                  placeholder="Tiền khách đưa (VNĐ)..."
                />
                <div style={{ fontSize: 13, whiteSpace: 'nowrap', color: '#fde68a' }}>
                  Tiền thừa: <strong>{formatVnd(cashChange)}</strong>
                </div>
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%', padding: '13px', fontSize: 15 }}
              disabled={cart.length === 0 || submitting || previewLoading}
              onClick={handleCheckout}
            >
              {submitting
                ? 'Đang trừ kho & tạo đơn...'
                : `[F9] THANH TOÁN & IN HÓA ĐƠN (${formatVnd(displayTotal)})`}
            </button>
          </div>
        </aside>
      </main>

      {/* Modal: Lịch sử đơn hàng tại quầy & Hủy đơn hoàn kho */}
      {ordersModalOpen && (
        <div className="modal-backdrop" onClick={() => setOrdersModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 14 }}>
              <h3 style={{ margin: 0 }}>Lịch sử đơn hàng chi nhánh ({activeStoreId})</h3>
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
                      background: '#141e30',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700 }}>
                        {ord.code}{' '}
                        <span
                          className="chip"
                          style={{
                            marginLeft: 6,
                            color:
                              ord.status === 'COMPLETED'
                                ? '#34d399'
                                : ord.status === 'CANCELLED'
                                  ? '#fca5a5'
                                  : '#fde68a',
                          }}
                        >
                          {ord.status}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>
                        {new Date(ord.createdAt).toLocaleString('vi-VN')} · Thu ngân:{' '}
                        {ord.cashierName} · Khách: {ord.customerName || 'Khách lẻ'}
                      </div>
                      {ord.cancelReason && (
                        <div style={{ fontSize: 12, color: '#fca5a5', marginTop: 2 }}>
                          Lý do hủy: {ord.cancelReason}
                        </div>
                      )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <strong style={{ color: '#34d399', marginRight: 6 }}>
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
                          onClick={() => handleCancelOrder(ord)}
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

      {/* Modal: Đăng ký khách hàng thân thiết mới */}
      {newCustomerModalOpen && (
        <div className="modal-backdrop" onClick={() => setNewCustomerModalOpen(false)}>
          <div
            className="modal-card"
            style={{ maxWidth: 420 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ marginTop: 0 }}>Đăng ký thẻ khách hàng thân thiết</h3>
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
      {redeemModalOpen && customer && (
        <div className="modal-backdrop" onClick={() => setRedeemModalOpen(false)}>
          <div
            className="modal-card"
            style={{ maxWidth: 500 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>
                Đổi điểm lấy Voucher ({customer.fullName} · {customer.currentPoints} điểm)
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
              {promotions
                .filter((p) => p.pointsCost > 0)
                .map((p) => {
                  const enough = customer.currentPoints >= p.pointsCost;
                  return (
                    <div
                      key={p.promotionId}
                      style={{
                        padding: 12,
                        borderRadius: 10,
                        border: '1px solid var(--border)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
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
                        onClick={() => handleRedeemPromotion(p)}
                      >
                        Đổi {p.pointsCost} điểm
                      </button>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
