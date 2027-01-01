import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../../constants/Colors';
import { useApp } from '../../../context/AppContext';
import { useToast } from '../../../context/ToastContext';
import { Order, OrderStatus } from '../../../types';
import { orderService } from '../../../services/api';
import { formatCurrency } from '../../../utils/format';
import { ScreenHeader } from '../../../components/common/ScreenHeader';
import { NotificationBell } from '../../../components/common/NotificationBell';
import { SegmentedTabs } from '../../../components/common/SegmentedTabs';
import { FilterChips } from '../../../components/common/FilterChips';
import { EmptyState } from '../../../components/common/EmptyState';
import { ALL_BRANCHES, InlineBranchPicker } from '../../../components/common/InlineBranchPicker';
import { OrderCard } from '../../../components/orders/OrderCard';
import { OrderDetailModal } from '../../../components/orders/OrderDetailModal';

type DateFilter = 'TODAY' | 'THIS_WEEK' | 'THIS_MONTH' | 'THIS_YEAR' | 'YEAR';
type StatusFilter = 'ALL' | OrderStatus;
type OrderView = 'CURRENT' | 'HISTORY';

/** Số đơn mỗi trang — bấm "Tải thêm" để lấy trang kế tiếp từ server */
const PAGE_SIZE = 20;

const DATE_OPTIONS: { key: DateFilter; label: string }[] = [
  { key: 'TODAY', label: 'Hôm nay' },
  { key: 'THIS_WEEK', label: 'Tuần này' },
  { key: 'THIS_MONTH', label: 'Tháng này' },
  { key: 'THIS_YEAR', label: 'Năm nay' },
];

const STATUS_OPTIONS: { key: StatusFilter; label: string }[] = [
  { key: 'ALL', label: 'Tất cả' },
  { key: 'COMPLETED', label: 'Hoàn tất' },
  { key: 'PENDING', label: 'Đang xử lý' },
  { key: 'CANCELLED', label: 'Đã huỷ' },
];

export default function OrdersScreen() {
  const { currentBranch, staff, cancelOrder, refreshAll, can, switchBranch } = useApp();
  const { showError } = useToast();
  /** Chi nhánh đang xem đơn: id chi nhánh hoặc 'ALL' cho toàn hệ thống */
  const [branchFilter, setBranchFilter] = useState<string>(currentBranch.id);
  const [orderView, setOrderView] = useState<OrderView>('CURRENT');
  const [dateFilter, setDateFilter] = useState<DateFilter>('TODAY');
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [yearPickerVisible, setYearPickerVisible] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [cashierFilter, setCashierFilter] = useState<string>('ALL');
  const [cashierPickerVisible, setCashierPickerVisible] = useState(false);
  const [cashierSearch, setCashierSearch] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const targetBranchId = branchFilter === ALL_BRANCHES ? undefined : branchFilter;
  /** Đổi bộ lọc = đổi key → danh sách cũ không còn dùng, hiện trạng thái đang tải */
  const requestKey = `${targetBranchId ?? 'ALL'}|${dateFilter}|${dateFilter === 'YEAR' ? selectedYear : ''}|${statusFilter}|${cashierFilter}`;
  const visibleDateOptions =
    orderView === 'HISTORY'
      ? [...DATE_OPTIONS.slice(0, 3), { key: 'YEAR' as const, label: 'Chọn năm' }]
      : DATE_OPTIONS.slice(0, 3).concat({ key: 'THIS_YEAR', label: 'Năm nay' });
  const availableYears = Array.from(
    { length: Math.max(1, new Date().getFullYear() - 1999) },
    (_, index) => new Date().getFullYear() - index
  );

  /**
   * Kết quả tải từ server kèm key bộ lọc. Không setState đồng bộ trong effect:
   * `loading` được suy ra từ việc key hiện tại đã có kết quả hay chưa.
   */
  const [result, setResult] = useState<{
    key: string;
    items: Order[];
    page: number;
    hasMore: boolean;
  } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  /** Bỏ kết quả của request cũ khi người dùng đổi bộ lọc liên tiếp */
  const requestRef = useRef(0);

  const items = useMemo(
    () => (result?.key === requestKey ? result.items : []),
    [result, requestKey]
  );
  const page = result?.key === requestKey ? result.page : 1;
  const hasMore = result?.key === requestKey ? result.hasMore : false;
  const loading = result?.key !== requestKey;

  const fetchOrders = useCallback(
    (nextPage: number) =>
      orderService.getOrders({
        branchId: targetBranchId,
        period: dateFilter === 'YEAR' ? undefined : dateFilter,
        year: dateFilter === 'YEAR' ? selectedYear : undefined,
        status: statusFilter,
        cashierId: cashierFilter === 'ALL' ? undefined : cashierFilter,
        page: nextPage,
        limit: PAGE_SIZE,
      }),
    [targetBranchId, dateFilter, selectedYear, statusFilter, cashierFilter]
  );

  useEffect(() => {
    const requestId = ++requestRef.current;
    const key = requestKey;
    fetchOrders(1)
      .then((res) => {
        if (requestRef.current !== requestId) return;
        setResult({ key, items: res, page: 1, hasMore: res.length === PAGE_SIZE });
      })
      .catch((error) => {
        if (requestRef.current !== requestId) return;
        showError(error, 'Không thể tải danh sách đơn hàng.');
        setResult({ key, items: [], page: 1, hasMore: false });
      });
  }, [fetchOrders, requestKey, showError]);

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const res = await fetchOrders(page + 1);
      setResult((prev) =>
        prev && prev.key === requestKey
          ? {
              key: requestKey,
              items: [...prev.items, ...res],
              page: page + 1,
              hasMore: res.length === PAGE_SIZE,
            }
          : prev
      );
    } catch (error) {
      showError(error, 'Không thể tải thêm đơn hàng.');
    } finally {
      setLoadingMore(false);
    }
  };

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetchOrders(1);
      setResult({ key: requestKey, items: res, page: 1, hasMore: res.length === PAGE_SIZE });
      await refreshAll();
    } catch (error) {
      showError(error, 'Không thể tải danh sách đơn hàng.');
    } finally {
      setRefreshing(false);
    }
  }, [fetchOrders, requestKey, refreshAll, showError]);

  const cashierOptions = useMemo(() => {
    const candidates = [
      ...staff
        .filter(
          (member) =>
            member.isCashier &&
            (branchFilter === ALL_BRANCHES ||
              (member.branchIds?.length ? member.branchIds : [member.branchId]).includes(
                branchFilter
              ))
        )
        .map((member) => ({ id: member.id, name: member.name })),
      ...items
        .filter((order) => branchFilter === ALL_BRANCHES || order.branchId === branchFilter)
        .map((order) => ({ id: order.cashierId, name: order.cashierName })),
    ];
    const byId = new Map<string, { id: string; name: string }>();
    candidates.forEach((item) => byId.set(item.id, item));
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [staff, items, branchFilter]);
  const selectedCashierName =
    cashierFilter === 'ALL'
      ? 'Tất cả thu ngân'
      : cashierOptions.find((option) => option.id === cashierFilter)?.name ?? 'Chọn thu ngân';
  const visibleCashiers = cashierOptions.filter((option) =>
    option.name.toLocaleLowerCase('vi').includes(cashierSearch.trim().toLocaleLowerCase('vi'))
  );

  const summary = useMemo(() => {
    const completed = items.filter((order) => order.status === 'COMPLETED');
    return {
      count: items.length,
      revenue: completed.reduce((sum, order) => sum + order.totalAmount, 0),
    };
  }, [items]);

  const selectedOrder = items.find((order) => order.id === selectedOrderId) ?? null;

  const handleCancelOrder = async (orderId: string, reason: string) => {
    try {
      await cancelOrder(orderId, reason);
      setResult((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((order) =>
                order.id === orderId
                  ? { ...order, status: 'CANCELLED', cancelReason: reason }
                  : order
              ),
            }
          : prev
      );
      setSelectedOrderId(null);
    } catch {
      // Lỗi đã được ToastContext hiển thị; giữ nguyên modal để user thử lại
    }
  };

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
        <ScreenHeader
          title="Đơn hàng"
          subtitleNode={
            <InlineBranchPicker
              value={branchFilter}
              onSelect={(branchId) => {
                setBranchFilter(branchId);
                setCashierFilter('ALL');
                if (branchId !== ALL_BRANCHES) switchBranch(branchId);
              }}
              includeAll
              allLabel="Tất cả chi nhánh"
            />
          }
          right={<NotificationBell />}
        />

        <SegmentedTabs
          options={[
            { key: 'CURRENT', label: 'Đơn hiện tại' },
            { key: 'HISTORY', label: 'Lịch sử đơn hàng' },
          ]}
          selected={orderView}
          onSelect={(view) => {
            setOrderView(view);
            setDateFilter(view === 'HISTORY' ? 'YEAR' : 'TODAY');
            setStatusFilter('ALL');
            setCashierFilter('ALL');
          }}
        />

        <View style={styles.summaryCard}>
          <View>
            <Text style={styles.summaryLabel}>
              {hasMore || page > 1 ? 'Đơn đã tải' : 'Đơn trong kỳ'}
            </Text>
            <Text style={styles.summaryValue}>{summary.count} đơn</Text>
          </View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryRight}>
            <Text style={styles.summaryLabel}>Doanh thu hoàn tất</Text>
            <Text style={styles.summaryValue}>{formatCurrency(summary.revenue)}</Text>
          </View>
        </View>

        {orderView === 'HISTORY' && (
          <Text style={styles.historyHint}>
            Đang xem đơn năm {selectedYear}. Chọn năm khác để tra cứu lịch sử.
          </Text>
        )}
        <SegmentedTabs
          options={visibleDateOptions}
          selected={dateFilter}
          onSelect={(filter) => {
            if (filter === 'YEAR') {
              setYearPickerVisible(true);
              return;
            }
            setDateFilter(filter);
          }}
        />

        <FilterChips options={STATUS_OPTIONS} selected={statusFilter} onSelect={setStatusFilter} />

        <TouchableOpacity
          style={styles.cashierSelect}
          onPress={() => setCashierPickerVisible(true)}
          activeOpacity={0.8}
        >
          <Ionicons name="person-outline" size={17} color={Colors.textSecondary} />
          <Text style={styles.cashierSelectLabel}>Thu ngân</Text>
          <Text style={styles.cashierSelectValue} numberOfLines={1}>
            {selectedCashierName}
          </Text>
          <Ionicons name="chevron-down" size={17} color={Colors.textMuted} />
        </TouchableOpacity>

        {loading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator color={Colors.primary} />
          </View>
        ) : items.length === 0 ? (
          <EmptyState
            icon="receipt-outline"
            title="Chưa có đơn hàng"
            description="Thử đổi bộ lọc thời gian hoặc trạng thái để xem đơn khác."
          />
        ) : (
          <>
            {items.map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                onPress={() => setSelectedOrderId(order.id)}
              />
            ))}
            {hasMore && (
              <TouchableOpacity
                style={styles.loadMoreBtn}
                activeOpacity={0.85}
                disabled={loadingMore}
                onPress={() => void loadMore()}
              >
                {loadingMore ? (
                  <ActivityIndicator size="small" color={Colors.primary} />
                ) : (
                  <>
                    <Ionicons name="chevron-down" size={16} color={Colors.primary} />
                    <Text style={styles.loadMoreText}>Tải thêm đơn cũ hơn</Text>
                  </>
                )}
              </TouchableOpacity>
            )}
          </>
        )}

        <View style={styles.bottomSpacer} />
      </ScrollView>

      <Modal
        visible={cashierPickerVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setCashierPickerVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.cashierModal}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Chọn thu ngân</Text>
              <TouchableOpacity onPress={() => setCashierPickerVisible(false)} hitSlop={10}>
                <Ionicons name="close" size={22} color={Colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <View style={styles.searchBox}>
              <Ionicons name="search-outline" size={18} color={Colors.textMuted} />
              <TextInput
                value={cashierSearch}
                onChangeText={setCashierSearch}
                placeholder="Tìm tên thu ngân"
                placeholderTextColor={Colors.textMuted}
                style={styles.searchInput}
                autoCorrect={false}
              />
            </View>
            <ScrollView style={styles.cashierList} keyboardShouldPersistTaps="handled">
              <TouchableOpacity
                style={styles.cashierOption}
                onPress={() => {
                  setCashierFilter('ALL');
                  setCashierPickerVisible(false);
                  setCashierSearch('');
                }}
              >
                <Text style={styles.cashierOptionText}>Tất cả thu ngân</Text>
                {cashierFilter === 'ALL' && (
                  <Ionicons name="checkmark" size={19} color={Colors.primary} />
                )}
              </TouchableOpacity>
              {visibleCashiers.map((cashier) => (
                <TouchableOpacity
                  key={cashier.id}
                  style={styles.cashierOption}
                  onPress={() => {
                    setCashierFilter(cashier.id);
                    setCashierPickerVisible(false);
                    setCashierSearch('');
                  }}
                >
                  <Text style={styles.cashierOptionText} numberOfLines={1}>
                    {cashier.name}
                  </Text>
                  {cashierFilter === cashier.id && (
                    <Ionicons name="checkmark" size={19} color={Colors.primary} />
                  )}
                </TouchableOpacity>
              ))}
              {visibleCashiers.length === 0 && (
                <Text style={styles.noCashier}>Không tìm thấy thu ngân.</Text>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal
        visible={yearPickerVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setYearPickerVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.cashierModal}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Chọn năm</Text>
              <TouchableOpacity onPress={() => setYearPickerVisible(false)} hitSlop={10}>
                <Ionicons name="close" size={22} color={Colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <ScrollView style={styles.cashierList} keyboardShouldPersistTaps="handled">
              {availableYears.map((year) => (
                <TouchableOpacity
                  key={year}
                  style={styles.cashierOption}
                  onPress={() => {
                    setSelectedYear(year);
                    setDateFilter('YEAR');
                    setYearPickerVisible(false);
                  }}
                >
                  <Text style={styles.cashierOptionText}>Năm {year}</Text>
                  {selectedYear === year && (
                    <Ionicons name="checkmark" size={19} color={Colors.primary} />
                  )}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <OrderDetailModal
        order={selectedOrder}
        onClose={() => setSelectedOrderId(null)}
        onCancelOrder={handleCancelOrder}
        cancelDisabled={!can('orders')}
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
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface,
    marginHorizontal: 20,
    marginBottom: 16,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  historyHint: {
    marginHorizontal: 20,
    marginBottom: 10,
    color: Colors.textSecondary,
    fontSize: 13,
  },
  summaryDivider: {
    width: 1,
    height: 34,
    backgroundColor: Colors.border,
    marginHorizontal: 16,
  },
  summaryRight: {
    flex: 1,
  },
  summaryLabel: {
    fontSize: 12,
    color: Colors.textSecondary,
    fontWeight: '500',
  },
  summaryValue: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginTop: 4,
  },
  loadingBox: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  loadMoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 46,
    marginHorizontal: 20,
    marginTop: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
  },
  loadMoreText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primary,
  },
  cashierSelect: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 20,
    marginBottom: 14,
    minHeight: 46,
    paddingHorizontal: 13,
    borderRadius: 12,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  cashierSelectLabel: { color: Colors.textSecondary, fontSize: 13, fontWeight: '600' },
  cashierSelectValue: { color: Colors.textPrimary, fontSize: 13, flex: 1, textAlign: 'right' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.38)',
    justifyContent: 'center',
    padding: 24,
  },
  cashierModal: { maxHeight: '75%', borderRadius: 18, backgroundColor: Colors.surface, padding: 18 },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  modalTitle: { color: Colors.textPrimary, fontSize: 17, fontWeight: '700' },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 10,
    paddingHorizontal: 11,
    backgroundColor: Colors.background,
    minHeight: 42,
    marginBottom: 8,
  },
  searchInput: { flex: 1, color: Colors.textPrimary, fontSize: 14, paddingVertical: 8 },
  cashierList: { flexGrow: 0, maxHeight: 360 },
  cashierOption: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderLight,
  },
  cashierOptionText: { color: Colors.textPrimary, fontSize: 14, flex: 1, marginRight: 10 },
  noCashier: { paddingVertical: 16, textAlign: 'center', color: Colors.textMuted, fontSize: 13 },
  bottomSpacer: {
    height: 16,
  },
});
