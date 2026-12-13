import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginPage } from './features/pos/LoginPage';
import { PosPage } from './features/pos/PosPage';
import { ReceiptPage } from './features/pos/ReceiptPage';

const RequireAuth: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
};

export const App: React.FC = () => (
  <AuthProvider>
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        {/* Module Bạn A: Bán hàng POS & In hóa đơn (web-app/src/features/pos/) */}
        <Route
          path="/pos"
          element={
            <RequireAuth>
              <PosPage />
            </RequireAuth>
          }
        />
        <Route
          path="/pos/receipt/:orderId"
          element={
            <RequireAuth>
              <ReceiptPage />
            </RequireAuth>
          }
        />
        {/* Điểm chờ tích hợp cho Bạn B: /admin/* (features/admin/) và /catalog-inventory/* (features/inventory/) */}
        <Route path="*" element={<Navigate to="/pos" replace />} />
      </Routes>
    </BrowserRouter>
  </AuthProvider>
);
