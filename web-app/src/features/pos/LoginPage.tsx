import React, { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import type { UserRole } from './types';

const DEMO_ACCOUNTS = [
  { label: 'Admin (admin@storeops.vn)', email: 'admin@storeops.vn' },
  { label: 'Admin (thuan@gmail.com)', email: 'thuan@gmail.com' },
  { label: 'Quản lý Q.1 (Minh Anh)', email: 'minhanh@cuahang.vn' },
  { label: 'Thu ngân Q.1 (Hoàng Nam)', email: 'hoangnam@cuahang.vn' },
  { label: 'Thu ngân Thủ Đức (Nhật Minh)', email: 'nhatminh@cuahang.vn' },
];

export const defaultRouteForRole = (role: UserRole): string => {
  if (role === 'ADMIN' || role === 'MANAGER') return '/admin/reports';
  return '/pos';
};

export const LoginPage: React.FC = () => {
  const { user, login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('admin@storeops.vn');
  const [password, setPassword] = useState('123456');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (user) {
    return <Navigate to={defaultRouteForRole(user.role)} replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const loggedIn = await login(email.trim(), password);
      navigate(defaultRouteForRole(loggedIn.role), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đăng nhập thất bại.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="login-brand-bar">
          <div className="login-brand-icon">SM</div>
          <div>
            <span className="login-badge">SOA API Gateway :5000 · /api/v1</span>
            <h1>Store Manager — Web Portal</h1>
          </div>
        </div>
        <p>Hệ thống quản lý chuỗi cửa hàng, kho vận, báo cáo &amp; quầy bán hàng POS</p>

        {error && (
          <div className="toast-banner toast-error" style={{ borderRadius: 8, marginBottom: 14 }}>
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="login-email">Email nhân viên</label>
            <input
              id="login-email"
              className="input"
              type="text"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@storeops.vn"
              required
            />
          </div>
          <div className="field">
            <label htmlFor="login-password">Mật khẩu</label>
            <input
              id="login-password"
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••"
              required
            />
          </div>
          <button
            className="btn btn-primary"
            type="submit"
            disabled={loading}
            style={{ width: '100%', marginTop: 6, padding: '12px', fontSize: 15 }}
          >
            {loading ? 'Đang xác thực...' : 'Đăng nhập hệ thống'}
          </button>
        </form>

        <div className="demo-accounts">
          <div className="demo-accounts-title">
            Chọn nhanh tài khoản demo (mật khẩu: 123456):
          </div>
          <div className="demo-chips">
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.email}
                type="button"
                className={`chip ${email === acc.email ? 'active' : ''}`}
                onClick={() => {
                  setEmail(acc.email);
                  setPassword('123456');
                }}
              >
                {acc.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
