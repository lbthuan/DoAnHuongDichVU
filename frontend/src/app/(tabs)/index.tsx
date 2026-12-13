import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Colors } from '../../constants/Colors';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { Header } from '../../components/dashboard/Header';
import { TimeFilterTabs, TimeFilter } from '../../components/dashboard/TimeFilterTabs';
import { RevenueCard } from '../../components/dashboard/RevenueCard';
import { StatsRow } from '../../components/dashboard/StatsRow';
import { QuickActions } from '../../components/dashboard/QuickActions';
import { WeeklyChartCard } from '../../components/dashboard/WeeklyChartCard';
import { LowStockAlertCard } from '../../components/dashboard/LowStockAlertCard';
import { RecentOrdersSection } from '../../components/dashboard/RecentOrdersSection';
import { OrderDetailModal } from '../../components/orders/OrderDetailModal';
import { MOCK_ORDER_COUNT_DELTA, MOCK_OVERVIEWS } from '../../services/mockData';
import { DailyOverview, Order, TopProduct } from '../../types';
import { dashboardService, USE_MOCK } from '../../services/api';
import type { SevenDayPoint } from '../../services/api/dashboardService';
import { TopProductsCard } from '../../components/dashboard/TopProductsCard';

const EMPTY_OVERVIEW: DailyOverview = {
  todayRevenue: 0,
  yesterdayRevenue: 0,
  revenueChangePercent: 0,
  todayOrderCount: 0,
  activeStaffCount: 0,
  lowStockItemCount: 0,
  profitAmount: null,
  profitIsEstimated: false,
};

const REVENUE_LABELS: Record<TimeFilter, { label: string; comparison: string }> = {
  TODAY: { label: 'Doanh thu hôm nay', comparison: 'so với hôm qua' },
  THIS_WEEK: { label: 'Doanh thu tuần này', comparison: 'so với tuần trước' },
  THIS_MONTH: { label: 'Doanh thu tháng này', comparison: 'so với tháng trước' },
  THIS_YEAR: { label: 'Doanh thu năm nay', comparison: 'so với năm trước' },
};

interface DashboardData {
  branchId: string;
  period: TimeFilter;
  overview: DailyOverview;
  orderCountDelta: number;
  revenuePoints: SevenDayPoint[];
  topProducts: TopProduct[];
}

export default function OverviewScreen() {
  const router = useRouter();
  const {
    currentBranch,
    currentUser,
    orders,
    cancelOrder,
    refreshAll,
    isAuthenticated,
    can,
    canViewStaff,
    isAdmin,
  } = useApp();
  const { showError } = useToast();
  const canViewRevenue = can('revenue');
  const canAdjustPrice = isAdmin || (currentUser.staffRole === 'Quản lý' && can('pricing'));

  const [timeFilter, setTimeFilter] = useState<TimeFilter>('TODAY');
  const [branchSelection, setBranchSelection] = useState(() => ({
    currentBranchId: currentBranch.id,
    reportBranchId: currentBranch.id,
  }));
  const reportBranchId =
    branchSelection.currentBranchId === currentBranch.id
      ? branchSelection.reportBranchId
      : currentBranch.id;
  const [refreshing, setRefreshing] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [dashboardData, setDashboardData] = useState<DashboardData | null>(null);
  const selectReportBranch = useCallback(
    (branchId: string) =>
      setBranchSelection({ currentBranchId: currentBranch.id, reportBranchId: branchId }),
    [currentBranch.id]
  );
  const currentData =
    dashboardData?.branchId === reportBranchId && dashboardData.period === timeFilter
      ? dashboardData
      : null;
  const overview: DailyOverview = currentData
    ? currentData.overview
    : USE_MOCK
      ? MOCK_OVERVIEWS[timeFilter]
      : EMPTY_OVERVIEW;
  const orderDelta = currentData
    ? currentData.orderCountDelta
    : USE_MOCK
      ? MOCK_ORDER_COUNT_DELTA[timeFilter]
      : 0;
  const revenuePoints = currentData ? currentData.revenuePoints : [];

  const loadDashboard = useCallback(async () => {
    if (!canViewRevenue) return;
    try {
      const [res, points, topProducts] = await Promise.all([
        dashboardService.getOverview(reportBranchId, timeFilter),
        dashboardService.getSevenDaysRevenue(reportBranchId),
        dashboardService.getTopProducts(reportBranchId),
      ]);
      setDashboardData({
        branchId: reportBranchId,
        period: timeFilter,
        overview: res.overview,
        orderCountDelta: res.orderCountDelta,
        revenuePoints: points,
        topProducts,
      });
    } catch (error) {
      showError(error, 'Không thể tải dữ liệu tổng quan.');
    }
  }, [canViewRevenue, reportBranchId, showError, timeFilter]);

  useEffect(() => {
    // Chưa đăng nhập thì không gọi API (server sẽ trả 401 và đá về /login).
    if (!isAuthenticated || !canViewRevenue) return;
    let active = true;
    Promise.all([
      dashboardService.getOverview(reportBranchId, timeFilter),
      dashboardService.getSevenDaysRevenue(reportBranchId),
      dashboardService.getTopProducts(reportBranchId),
    ])
      .then(([res, points, topProducts]) => {
        if (!active) return;
        setDashboardData({
          branchId: reportBranchId,
          period: timeFilter,
          overview: res.overview,
          orderCountDelta: res.orderCountDelta,
          revenuePoints: points,
          topProducts,
        });
      })
      .catch((error) => {
        if (!active) return;
        showError(error, 'Không thể tải dữ liệu tổng quan.');
      });
    return () => {
      active = false;
    };
  }, [canViewRevenue, reportBranchId, isAuthenticated, showError, timeFilter]);

  const recentOrders = useMemo(
    () =>
      orders
        .filter((order) => order.branchId === currentBranch.id)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, 3),
    [orders, currentBranch.id]
  );

  const labels = REVENUE_LABELS[timeFilter];

  /**
   * Nút bị mờ vì thiếu quyền: bấm vào báo ngắn gọn lý do, để người dùng không
   * tưởng ứng dụng bị lỗi.
   */
  const openGuarded = (allowed: boolean, path: string, message: string) => () => {
    if (!allowed) {
      showError(undefined, message);
      return;
    }
    router.push(path as any);
  };

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([loadDashboard(), refreshAll()]);
    } finally {
      setRefreshing(false);
    }
  }, [loadDashboard, refreshAll]);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={Colors.primary}
            colors={[Colors.primary]}
          />
        }
      >
        <Header
          branchId={reportBranchId}
          showBranchPicker={canViewRevenue}
          isAdmin={isAdmin}
          onBranchSelect={selectReportBranch}
        />

        <TimeFilterTabs selected={timeFilter} onSelect={setTimeFilter} />

        {canViewRevenue && <RevenueCard
          overview={overview}
          label={labels.label}
          comparisonLabel={labels.comparison}
          onPress={reportBranchId === currentBranch.id ? () => router.push('/(tabs)/orders' as any) : undefined}
        />}

        {canViewRevenue && <StatsRow
          orderCount={overview.todayOrderCount}
          newOrdersDelta={orderDelta}
          profitAmount={overview.profitAmount}
          profitIsEstimated={overview.profitIsEstimated}
        />}

        <QuickActions
          onCreateTransfer={openGuarded(
            can('inventory'),
            '/create-transfer',
            'Tài khoản của bạn không có quyền chuyển hàng.'
          )}
          onImportStock={openGuarded(
            can('import'),
            '/purchase',
            'Tài khoản của bạn không có quyền nhập hàng.'
          )}
          onAdjustPrice={openGuarded(
            canAdjustPrice,
            '/price-adjust',
            'Quản lý cần được Admin cấp quyền mới được chỉnh giá bán.'
          )}
          onViewCustomers={openGuarded(
            canViewStaff,
            '/(tabs)/staff',
            'Không thể xem danh sách nhân viên.'
          )}
          disabledActions={[
            ...(can('inventory') ? [] : ['create_transfer' as const]),
            ...(can('import') ? [] : ['import_stock' as const]),
            ...(canAdjustPrice ? [] : ['adjust_price' as const]),
            ...(canViewStaff ? [] : ['customers' as const]),
          ]}
        />

        {canViewRevenue && <WeeklyChartCard
          points={revenuePoints}
          onPressDetail={reportBranchId === currentBranch.id ? () => router.push('/(tabs)/orders' as any) : undefined}
        />}

        {canViewRevenue && <TopProductsCard products={currentData?.topProducts ?? []} />}

        {can('inventory') && (
          <LowStockAlertCard
            count={overview.lowStockItemCount}
            onPress={() => router.push('/(tabs)/inventory' as any)}
          />
        )}

        {can('orders') && reportBranchId === currentBranch.id && (
          <RecentOrdersSection
            orders={recentOrders}
            onViewAll={() => router.push('/(tabs)/orders' as any)}
            onSelectOrder={(order) => setSelectedOrder(order)}
          />
        )}
      </ScrollView>

      <OrderDetailModal
        order={selectedOrder}
        onClose={() => setSelectedOrder(null)}
        cancelDisabled={!can('orders')}
        onCancelOrder={async (orderId, reason) => {
          try {
            await cancelOrder(orderId, reason);
            setSelectedOrder((prev) =>
              prev && prev.id === orderId
                ? { ...prev, status: 'CANCELLED', cancelReason: reason }
                : prev
            );
            await refreshAll();
          } catch {
            // Lỗi đã được ToastContext hiển thị
          }
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  container: {
    flex: 1,
  },
  contentContainer: {
    paddingBottom: 20,
  },
});
