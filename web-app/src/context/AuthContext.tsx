import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { requestV1, tokenStorage } from '../services/apiClient';
import type { AuthUser } from '../features/pos/types';

const HEARTBEAT_INTERVAL_MS = 5 * 60 * 1000; // Chuẩn đặc tả FR-ID-09: mỗi 5 phút

interface AuthContextValue {
  user: AuthUser | null;
  lastHeartbeatAt: string | null;
  activeStoreId: string;
  setActiveStoreId: (storeId: string) => void;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  triggerHeartbeat: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(() => {
    const raw = tokenStorage.getUserRaw();
    if (!raw) return null;
    try {
      return JSON.parse(raw) as AuthUser;
    } catch {
      return null;
    }
  });
  const [lastHeartbeatAt, setLastHeartbeatAt] = useState<string | null>(null);
  const [activeStoreId, setActiveStoreId] = useState<string>(() => user?.storeId || 'b1');

  useEffect(() => {
    if (user?.storeId) {
      setActiveStoreId(user.storeId);
    }
  }, [user?.storeId]);

  const triggerHeartbeat = useCallback(async () => {
    if (!tokenStorage.getAccessToken()) return;
    try {
      const res = await requestV1<{ lastActiveAt: string }>('/api/v1/auth/heartbeat', {
        method: 'POST',
      });
      setLastHeartbeatAt(res.data?.lastActiveAt ?? new Date().toISOString());
    } catch {
      // Không ngắt ca làm việc nếu mạng chập chờn tạm thời
    }
  }, []);

  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null);
    };
    window.addEventListener('pos:unauthorized', onUnauthorized);
    return () => window.removeEventListener('pos:unauthorized', onUnauthorized);
  }, []);

  useEffect(() => {
    if (!user) return;
    triggerHeartbeat();
    const timer = window.setInterval(triggerHeartbeat, HEARTBEAT_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [user, triggerHeartbeat]);

  const login = async (email: string, password: string): Promise<AuthUser> => {
    const res = await requestV1<{
      accessToken: string;
      refreshToken: string;
      user: AuthUser;
    }>('/api/v1/auth/login', {
      method: 'POST',
      body: { email, password },
      skipAuthRedirect: true,
    });

    tokenStorage.saveSession(res.data.accessToken, res.data.refreshToken, res.data.user);
    setUser(res.data.user);
    if (res.data.user.storeId) {
      setActiveStoreId(res.data.user.storeId);
    }
    setLastHeartbeatAt(new Date().toISOString());
    return res.data.user;
  };

  const logout = async () => {
    try {
      if (tokenStorage.getAccessToken()) {
        await requestV1('/api/v1/auth/logout', { method: 'POST', skipAuthRedirect: true });
      }
    } catch {
      // Bỏ qua lỗi mạng khi đăng xuất
    } finally {
      tokenStorage.clear();
      setUser(null);
      setLastHeartbeatAt(null);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        lastHeartbeatAt,
        activeStoreId,
        setActiveStoreId,
        login,
        logout,
        triggerHeartbeat,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextValue => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth phải được dùng bên trong AuthProvider');
  return ctx;
};
