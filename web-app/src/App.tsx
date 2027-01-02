import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginPage, defaultRouteForRole } from './features/pos/LoginPage';
import { PosPage } from './features/pos/PosPage';
import { ReceiptPage } from './features/pos/ReceiptPage';
import { StoresPage } from './features/admin/StoresPage';
import { PromotionsPage } from './features/admin/PromotionsPage';
import { ReportsPage } from './features/admin/ReportsPage';
import { OrdersPage } from './features/admin/OrdersPage';
import { InvoiceLogsPage } from './features/admin/InvoiceLogsPage';
import { UsersPage } from './features/admin/UsersPage';
import { NotificationsPage } from './features/pos/NotificationsPage';
import { ProductsPage } from './features/inventory/ProductsPage';
import { CategoriesPage } from './features/inventory/CategoriesPage';
import { InventoriesPage } from './features/inventory/InventoriesPage';
import { TransfersPage } from './features/inventory/TransfersPage';
import { AlertsPage } from './features/inventory/AlertsPage';
import { AuditsPage } from './features/inventory/AuditsPage';
import { ExpiredDisposalsPage } from './features/inventory/ExpiredDisposalsPage';
import { ImportsPage } from './features/inventory/ImportsPage';

const RequireAuth: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
};

const RequireRole: React.FC<{ roles: string[]; children: React.ReactNode }> = ({
  roles,
  children,
}) => {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (!roles.includes(user.role)) {
    return <Navigate to={defaultRouteForRole(user.role)} replace />;
  }
  return <>{children}</>;
};

const HomeRedirect: React.FC = () => {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={defaultRouteForRole(user.role)} replace />;
};

export const App: React.FC = () => (
  <AuthProvider>
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<HomeRedirect />} />

        {/* Quầy bán hàng POS & Hóa đơn */}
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
        <Route
          path="/notifications"
          element={
            <RequireAuth>
              <NotificationsPage />
            </RequireAuth>
          }
        />

        {/* Phân hệ Quản trị (/admin/*) */}
        <Route path="/admin" element={<Navigate to="/admin/reports" replace />} />
        <Route
          path="/admin/reports"
          element={
            <RequireRole roles={['ADMIN', 'MANAGER']}>
              <ReportsPage />
            </RequireRole>
          }
        />
        <Route
          path="/admin/orders"
          element={
            <RequireRole roles={['ADMIN', 'MANAGER']}>
              <OrdersPage />
            </RequireRole>
          }
        />
        <Route
          path="/admin/stores"
          element={
            <RequireRole roles={['ADMIN']}>
              <StoresPage />
            </RequireRole>
          }
        />
        <Route
          path="/admin/promotions"
          element={
            <RequireRole roles={['ADMIN']}>
              <PromotionsPage />
            </RequireRole>
          }
        />
        <Route
          path="/admin/users"
          element={
            <RequireRole roles={['ADMIN', 'MANAGER']}>
              <UsersPage />
            </RequireRole>
          }
        />
        <Route
          path="/admin/invoice-logs"
          element={
            <RequireRole roles={['ADMIN']}>
              <InvoiceLogsPage />
            </RequireRole>
          }
        />

        {/* Phân hệ Sản phẩm & Kho (/catalog-inventory/*) */}
        <Route
          path="/catalog-inventory"
          element={<Navigate to="/catalog-inventory/inventories" replace />}
        />
        <Route
          path="/catalog-inventory/products"
          element={
            <RequireRole roles={['ADMIN', 'MANAGER']}>
              <ProductsPage />
            </RequireRole>
          }
        />
        <Route
          path="/catalog-inventory/categories"
          element={
            <RequireRole roles={['ADMIN', 'MANAGER']}>
              <CategoriesPage />
            </RequireRole>
          }
        />
        <Route
          path="/catalog-inventory/inventories"
          element={
            <RequireRole roles={['ADMIN', 'MANAGER']}>
              <InventoriesPage />
            </RequireRole>
          }
        />
        <Route
          path="/catalog-inventory/transfers"
          element={
            <RequireRole roles={['ADMIN', 'MANAGER']}>
              <TransfersPage />
            </RequireRole>
          }
        />
        <Route
          path="/catalog-inventory/alerts"
          element={
            <RequireRole roles={['ADMIN', 'MANAGER']}>
              <AlertsPage />
            </RequireRole>
          }
        />
        <Route
          path="/catalog-inventory/audits"
          element={
            <RequireRole roles={['ADMIN', 'MANAGER']}>
              <AuditsPage />
            </RequireRole>
          }
        />
        <Route
          path="/catalog-inventory/expired-disposals"
          element={
            <RequireRole roles={['ADMIN', 'MANAGER']}>
              <ExpiredDisposalsPage />
            </RequireRole>
          }
        />
        <Route
          path="/catalog-inventory/imports"
          element={
            <RequireRole roles={['ADMIN', 'MANAGER']}>
              <ImportsPage />
            </RequireRole>
          }
        />

        <Route path="*" element={<HomeRedirect />} />
      </Routes>
    </BrowserRouter>
  </AuthProvider>
);
