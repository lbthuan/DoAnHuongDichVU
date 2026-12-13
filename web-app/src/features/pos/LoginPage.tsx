import React, { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';

const DEMO_ACCOUNTS = [
  { label: 'Thu ngân Q.1 (Hoàng Nam)', email: 'hoangnam@cuahang.vn' },
  { label: 'Quản lý Q.1 (Minh Anh)', email: 'minhanh@cuahang.vn' },
  { label: 'Thu ngân Thủ Đức (Nhật Minh)', email: 'nhatminh@cuahang.vn' },
  { label: 'Admin Hệ thống', email: 'admin@storeops.vn' },
];

export const LoginPage: React.FC = () => {
  const { user, login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('hoangnam@cuahang.vn');
  const [password, setPassword] = useState('123456');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (user) {
    return <Navigate to="/pos" replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(email.trim(), password);
      navigate('/pos', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đăng nhập thất bại.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-shell">
      <div className="login-card">
        <span className="login-badge">SOA API Gateway :5000 · /api/v1</span>
        <h1>Web POS Bán Hàng</h1>
        <p>Quầy thu ngân, tích điểm khách hàng thân thiết & in hóa đơn</p>

        {error && (
          <div className="toast-banner toast-error" style={{ borderRadius: 8, marginBottom: 14 }}>
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label>Email nhân viên</label>
            <input
              className="input"
              type="text"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="hoangnam@cuahang.vn"
              required
            />
          </div>
          <div className="field">
            <label>Mật khẩu</label>
            <input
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
            style={{ width: '100%', marginTop: 6, padding: '12px' }}
          >
            {loading ? 'Đang xác thực...' : 'Đăng nhập vào ca bán hàng'}
          </button>
        </form>

        <div className="demo-accounts">
          <div className="demo-accounts-title">Chọn nhanh tài khoản mẫu (mật khẩu: 123456):</div>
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
