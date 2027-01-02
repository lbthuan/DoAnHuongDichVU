import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { posApi } from './posApi';
import type { OrderReceipt } from './types';

const formatVnd = (amount: number) => `${Math.round(amount).toLocaleString('vi-VN')}đ`;

const PAYMENT_TEXT: Record<string, string> = {
  CASH: 'Tiền mặt',
  QR: 'Chuyển khoản QR',
  CARD: 'Thẻ ngân hàng',
  TRANSFER: 'Chuyển khoản',
};

export const ReceiptPage: React.FC = () => {
  const { orderId } = useParams<{ orderId: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [receipt, setReceipt] = useState<OrderReceipt | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!orderId) return;
    setLoading(true);
    posApi
      .getReceipt(orderId)
      .then((data) => setReceipt(data))
      .catch((err) => setError(err instanceof Error ? err.message : 'Không tải được hóa đơn.'))
      .finally(() => setLoading(false));
  }, [orderId]);

  if (loading) {
    return (
      <div className="receipt-page">
        <p>Đang tải mẫu hóa đơn...</p>
      </div>
    );
  }

  if (error || !receipt) {
    return (
      <div className="receipt-page">
        <div className="toast-banner toast-error" style={{ borderRadius: 8 }}>
          {error || 'Không tìm thấy hóa đơn.'}
        </div>
        <button type="button" className="btn btn-primary" onClick={() => navigate('/pos')}>
          ← Quay lại quầy POS
        </button>
      </div>
    );
  }

  return (
    <div className="receipt-page">
      <div className="receipt-actions no-print">
        <button type="button" className="btn btn-secondary" onClick={() => navigate('/pos')}>
          ← Quầy bán hàng POS
        </button>
        {(user?.role === 'ADMIN' || user?.role === 'MANAGER') && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => navigate('/admin/orders')}
          >
            Danh sách đơn hàng
          </button>
        )}
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>
          In hóa đơn nhiệt (Ctrl + P)
        </button>
      </div>

      <article className="receipt-paper">
        <div className="receipt-center">
          <div style={{ fontWeight: 800, fontSize: 16 }}>{receipt.brandName}</div>
          <div style={{ fontWeight: 700, marginTop: 2 }}>{receipt.store.name}</div>
          {receipt.store.address && (
            <div style={{ fontSize: 11, color: '#374151', marginTop: 2 }}>
              {receipt.store.address}
            </div>
          )}
          <div style={{ fontWeight: 800, fontSize: 15, marginTop: 10 }}>{receipt.receiptTitle}</div>
          {receipt.status === 'CANCELLED' && (
            <div style={{ color: '#b91c1c', fontWeight: 800, marginTop: 2 }}>
              [ĐƠN HÀNG ĐÃ HỦY]
            </div>
          )}
        </div>

        <hr className="receipt-divider" />

        <div className="receipt-row">
          <span>Số HĐ:</span>
          <strong>{receipt.code}</strong>
        </div>
        <div className="receipt-row">
          <span>Ngày giờ:</span>
          <span>{new Date(receipt.createdAt).toLocaleString('vi-VN')}</span>
        </div>
        <div className="receipt-row">
          <span>Thu ngân:</span>
          <span>{receipt.cashier.name}</span>
        </div>
        <div className="receipt-row">
          <span>Khách hàng:</span>
          <span>
            {receipt.customer.name}
            {receipt.customer.phone ? ` (${receipt.customer.phone})` : ''}
          </span>
        </div>

        <hr className="receipt-divider" />

        <table className="receipt-table">
          <thead>
            <tr style={{ borderBottom: '1px dashed #9ca3af' }}>
              <th style={{ textAlign: 'left' }}>Mặt hàng</th>
              <th style={{ textAlign: 'center' }}>SL</th>
              <th style={{ textAlign: 'right' }}>Thành tiền</th>
            </tr>
          </thead>
          <tbody>
            {receipt.items.map((item) => (
              <tr key={item.itemId}>
                <td>
                  <div style={{ fontWeight: 700 }}>{item.name}</div>
                  <div style={{ fontSize: 11, color: '#4b5563' }}>
                    {formatVnd(item.price)} × {item.quantity}
                  </div>
                </td>
                <td style={{ textAlign: 'center' }}>{item.quantity}</td>
                <td style={{ textAlign: 'right', fontWeight: 700 }}>
                  {formatVnd(item.lineTotal)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <hr className="receipt-divider" />

        <div className="receipt-row">
          <span>Tạm tính:</span>
          <span>{formatVnd(receipt.subtotal)}</span>
        </div>
        {receipt.discountAmount > 0 && (
          <div className="receipt-row">
            <span>Giảm giá {receipt.voucherCode ? `(${receipt.voucherCode})` : ''}:</span>
            <span>−{formatVnd(receipt.discountAmount)}</span>
          </div>
        )}
        <div className="receipt-row receipt-grand" style={{ marginTop: 6 }}>
          <span>TỔNG CỘNG:</span>
          <span>{formatVnd(receipt.totalAmount)}</span>
        </div>
        <div className="receipt-row">
          <span>Thanh toán:</span>
          <span>{PAYMENT_TEXT[receipt.paymentMethod] || receipt.paymentMethod}</span>
        </div>
        {receipt.pointsEarned > 0 && (
          <div className="receipt-row">
            <span>Điểm tích lũy cộng thẻ:</span>
            <strong>+{receipt.pointsEarned} điểm</strong>
          </div>
        )}

        <hr className="receipt-divider" />

        <div className="receipt-center" style={{ fontSize: 11, color: '#374151' }}>
          <div>{receipt.footerNote}</div>
          <div style={{ marginTop: 4 }}>Mã đối soát: {receipt.orderId}</div>
        </div>
      </article>
    </div>
  );
};
