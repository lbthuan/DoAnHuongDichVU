import React, { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { listNotifications } from '../features/pos/notificationsApi';
import type { UserRole } from '../features/pos/types';
import './AppLayout.css';

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  roles: UserRole[];
  badge?: number;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const Icon = {
  dashboard: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
    </svg>
  ),
  orders: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
      <rect x="9" y="3" width="6" height="4" rx="1" />
      <path d="M9 12h6M9 16h4" />
    </svg>
  ),
  pos: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="4" width="20" height="14" rx="2" />
      <path d="M8 20h8M12 18v2" />
      <path d="M6 9h5M6 13h3M15 9h3v4h-3z" />
    </svg>
  ),
  stores: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 9l1.5-5h15L21 9" />
      <path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0" />
      <path d="M5 12v8h14v-8" />
    </svg>
  ),
  users: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  ),
  categories: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 6h16M4 12h16M4 18h10" />
    </svg>
  ),
  products: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <path d="M3.27 6.96L12 12.01l8.73-5.05M12 22.08V12" />
    </svg>
  ),
  inventories: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 21h18M4 18V7l8-4 8 4v11" />
      <path d="M9 18v-5h6v5" />
    </svg>
  ),
  alerts: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  ),
  imports: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v12m0 0l-4-4m4 4l4-4" />
      <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </svg>
  ),
  transfers: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 2l4 4-4 4" />
      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <path d="M7 22l-4-4 4-4" />
      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
    </svg>
  ),
  audits: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 11l3 3L22 4" />
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
    </svg>
  ),
  expired: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  ),
  promotions: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <line x1="7" y1="7" x2="7.01" y2="7" />
    </svg>
  ),
  soap: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M8 13h8M8 17h6" />
    </svg>
  ),
  bell: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  ),
  menu: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  ),
  logout: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  ),
};

const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: 'Quản trị viên',
  MANAGER: 'Quản lý chi nhánh',
  CASHIER: 'Thu ngân',
  CUSTOMER: 'Khách hàng',
};

export interface AppLayoutProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({ title, subtitle, actions, children }) => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const role: UserRole = user?.role ?? 'CASHIER';

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    let cancelled = false;
    listNotifications(20)
      .then((res) => {
        if (!cancelled) setUnreadCount(res.unreadCount);
      })
      .catch(() => {
        // Không chặn giao diện nếu dịch vụ thông báo tạm gián đoạn.
      });
    return () => {
      cancelled = true;
    };
  }, [location.pathname]);

  const navGroups = useMemo<NavGroup[]>(() => {
    const allGroups: NavGroup[] = [
      {
        title: 'Tổng quan & Bán hàng',
        items: [
          {
            to: '/admin/reports',
            label: 'Dashboard & Báo cáo',
            icon: Icon.dashboard,
            roles: ['ADMIN', 'MANAGER'],
          },
          {
            to: '/admin/orders',
            label: 'Đơn hàng',
            icon: Icon.orders,
            roles: ['ADMIN', 'MANAGER'],
          },
          {
            to: '/pos',
            label: 'Quầy POS',
            icon: Icon.pos,
            roles: ['ADMIN', 'MANAGER', 'CASHIER'],
          },
        ],
      },
      {
        title: 'Hàng hóa & Kho',
        items: [
          {
            to: '/catalog-inventory/categories',
            label: 'Danh mục',
            icon: Icon.categories,
            roles: ['ADMIN', 'MANAGER'],
          },
          {
            to: '/catalog-inventory/products',
            label: 'Sản phẩm',
            icon: Icon.products,
            roles: ['ADMIN', 'MANAGER'],
          },
          {
            to: '/catalog-inventory/inventories',
            label: 'Tồn kho',
            icon: Icon.inventories,
            roles: ['ADMIN', 'MANAGER'],
          },
          {
            to: '/catalog-inventory/alerts',
            label: 'Cảnh báo tồn',
            icon: Icon.alerts,
            roles: ['ADMIN', 'MANAGER'],
          },
          {
            to: '/catalog-inventory/imports',
            label: 'Phiếu nhập',
            icon: Icon.imports,
            roles: ['ADMIN', 'MANAGER'],
          },
          {
            to: '/catalog-inventory/transfers',
            label: 'Chuyển kho',
            icon: Icon.transfers,
            roles: ['ADMIN', 'MANAGER'],
          },
          {
            to: '/catalog-inventory/audits',
            label: 'Kiểm kê',
            icon: Icon.audits,
            roles: ['ADMIN', 'MANAGER'],
          },
          {
            to: '/catalog-inventory/expired-disposals',
            label: 'Hàng hết hạn',
            icon: Icon.expired,
            roles: ['ADMIN', 'MANAGER'],
          },
        ],
      },
      {
        title: 'Quản trị & Hệ thống',
        items: [
          {
            to: '/admin/stores',
            label: 'Chi nhánh',
            icon: Icon.stores,
            roles: ['ADMIN'],
          },
          {
            to: '/admin/users',
            label: 'Nhân viên & Trực ca',
            icon: Icon.users,
            roles: ['ADMIN', 'MANAGER'],
          },
          {
            to: '/admin/promotions',
            label: 'Khuyến mãi & Loyalty',
            icon: Icon.promotions,
            roles: ['ADMIN'],
          },
          {
            to: '/admin/invoice-logs',
            label: 'Log hóa đơn SOAP',
            icon: Icon.soap,
            roles: ['ADMIN'],
          },
          {
            to: '/notifications',
            label: 'Thông báo',
            icon: Icon.bell,
            roles: ['ADMIN', 'MANAGER', 'CASHIER'],
            badge: unreadCount,
          },
        ],
      },
    ];

    return allGroups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => item.roles.includes(role)),
      }))
      .filter((group) => group.items.length > 0);
  }, [role, unreadCount]);

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="app-shell">
      {/* Topbar Cobalt Blue theo tông KiotViet */}
      <header className="app-topbar">
        <div className="app-topbar-left">
          <button
            type="button"
            className="app-icon-btn app-mobile-toggle"
            onClick={() => setSidebarOpen((open) => !open)}
            aria-label="Mở menu điều hướng"
          >
            {Icon.menu}
          </button>
          <Link
            to={role === 'CASHIER' ? '/pos' : '/admin/reports'}
            className="app-brand"
          >
            <span className="app-brand-mark">SM</span>
            <span className="app-brand-text">
              <strong>Store Manager</strong>
              <small>Quản lý chuỗi cửa hàng</small>
            </span>
          </Link>
        </div>

        <div className="app-topbar-right">
          <Link to="/pos" className="app-topbar-pos-btn">
            <span className="app-btn-icon">{Icon.pos}</span>
            <span>Bán hàng POS</span>
          </Link>

          <Link
            to="/notifications"
            className="app-icon-btn"
            title="Thông báo"
            aria-label="Thông báo"
          >
            {Icon.bell}
            {unreadCount > 0 && (
              <span className="app-notif-dot">{unreadCount > 99 ? '99+' : unreadCount}</span>
            )}
          </Link>

          <div className="app-user-pill">
            <div className="app-user-avatar">
              {(user?.fullName || 'U').slice(0, 1).toUpperCase()}
            </div>
            <div className="app-user-meta">
              <span className="app-user-name">{user?.fullName ?? 'Người dùng'}</span>
              <span className="app-user-role">
                {ROLE_LABELS[role]}
                {user?.storeName ? ` · ${user.storeName}` : ''}
              </span>
            </div>
          </div>

          <button
            type="button"
            className="app-logout-btn"
            onClick={() => void handleLogout()}
            title="Đăng xuất"
          >
            <span className="app-btn-icon">{Icon.logout}</span>
            <span className="app-logout-label">Đăng xuất</span>
          </button>
        </div>
      </header>

      <div className="app-body">
        {sidebarOpen && (
          <div className="app-sidebar-backdrop" onClick={() => setSidebarOpen(false)} />
        )}

        <aside className={`app-sidebar ${sidebarOpen ? 'open' : ''}`}>
          <nav className="app-sidebar-nav" aria-label="Điều hướng chính">
            {navGroups.map((group) => (
              <div className="app-nav-group" key={group.title}>
                <div className="app-nav-group-title">{group.title}</div>
                {group.items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `app-nav-item ${isActive ? 'active' : ''}`
                    }
                  >
                    <span className="app-nav-icon">{item.icon}</span>
                    <span className="app-nav-label">{item.label}</span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <span className="app-nav-badge">
                        {item.badge > 99 ? '99+' : item.badge}
                      </span>
                    )}
                  </NavLink>
                ))}
              </div>
            ))}
          </nav>
        </aside>

        <main className="app-main">
          <div className="app-page-header">
            <div>
              <h1 className="app-page-title">{title}</h1>
              {subtitle && <p className="app-page-subtitle">{subtitle}</p>}
            </div>
            {actions && <div className="app-page-actions">{actions}</div>}
          </div>
          <div className="app-page-content">{children}</div>
        </main>
      </div>
    </div>
  );
};
