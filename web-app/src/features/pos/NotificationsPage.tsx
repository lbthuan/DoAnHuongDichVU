import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError } from '../../services/apiClient';
import { useAuth } from '../../context/AuthContext';
import {
  deleteNotifications,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type NotificationItem,
} from './notificationsApi';
import '../admin/admin.css';

const errorText = (err: unknown): string => {
  if (err instanceof ApiClientError) {
    const fieldMessage = err.fields ? Object.values(err.fields)[0] : null;
    return fieldMessage || err.message;
  }
  return err instanceof Error ? err.message : 'Có lỗi xảy ra.';
};

const formatDateTime = (iso: string | null | undefined): string => {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const NotificationsPage: React.FC = () => {
  const { user, logout } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await listNotifications(50);
      setItems(result.items);
      setUnreadCount(result.unreadCount);
      setSelected((prev) => prev.filter((id) => result.items.some((item) => item.id === id)));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const toggleSelected = (id: string) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleMarkRead = async (item: NotificationItem) => {
    setNotice(null);
    setError(null);
    try {
      await markNotificationRead(item.id);
      await load();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const handleMarkAllRead = async () => {
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      const updated = await markAllNotificationsRead();
      setNotice(`Đã đánh dấu ${updated} thông báo là đã đọc.`);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSelected = async () => {
    if (selected.length === 0) return;
    if (!window.confirm(`Xoá ${selected.length} thông báo đã chọn?`)) return;
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      const removed = await deleteNotifications(selected);
      setNotice(`Đã xoá ${removed} thông báo.`);
      setSelected([]);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="admin-shell">
      <div className="admin-container">
        <div className="admin-topbar">
          <div>
            <h1>Thông báo</h1>
            <p>
              Thông báo của tài khoản bạn · Chưa đọc: <strong>{unreadCount}</strong>
            </p>
          </div>
          <nav className="admin-nav">
            {user?.role === 'ADMIN' && (
              <Link className="admin-link" to="/admin/stores">
                Quản trị
              </Link>
            )}
            {user?.role === 'MANAGER' && (
              <Link className="admin-link" to="/catalog-inventory/products">
                Sản phẩm & kho
              </Link>
            )}
            <Link className="admin-link" to="/pos">
              ← Về quầy bán hàng
            </Link>
            <button type="button" className="admin-link" onClick={() => void logout()}>
              Đăng xuất
            </button>
          </nav>
        </div>

        {notice && <div className="admin-banner success">{notice}</div>}
        {error && <div className="admin-banner error">{error}</div>}

        <div className="admin-card">
          <div className="admin-topbar" style={{ marginBottom: 12 }}>
            <h2>Danh sách thông báo ({items.length})</h2>
            <div className="admin-actions">
              <button
                className="admin-btn small"
                type="button"
                onClick={() => void handleMarkAllRead()}
                disabled={busy || unreadCount === 0}
              >
                Đánh dấu tất cả đã đọc
              </button>
              <button
                className="admin-btn small danger"
                type="button"
                onClick={() => void handleDeleteSelected()}
                disabled={busy || selected.length === 0}
              >
                Xoá đã chọn ({selected.length})
              </button>
            </div>
          </div>

          {loading ? (
            <div className="admin-empty">Đang tải thông báo...</div>
          ) : items.length === 0 ? (
            <div className="admin-empty">Không có thông báo nào.</div>
          ) : (
            <div className="notification-list">
              {items.map((item) => (
                <div
                  key={item.id}
                  className={item.isRead ? 'notification-item' : 'notification-item unread'}
                >
                  <input
                    type="checkbox"
                    checked={selected.includes(item.id)}
                    onChange={() => toggleSelected(item.id)}
                    aria-label={`Chọn thông báo ${item.title}`}
                  />
                  <div className="notification-body">
                    <div className="notification-title">
                      {item.title}
                      {!item.isRead && <span className="admin-badge">Chưa đọc</span>}
                    </div>
                    <div className="notification-message">{item.message}</div>
                    <div className="notification-time">{formatDateTime(item.createdAt)}</div>
                  </div>
                  {!item.isRead && (
                    <button
                      className="admin-btn small"
                      type="button"
                      onClick={() => void handleMarkRead(item)}
                      disabled={busy}
                    >
                      Đã đọc
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
