import React, { useCallback, useMemo, useState } from 'react';
import { Modal, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../constants/Colors';
import { useApp } from '../context/AppContext';
import { EmptyState } from '../components/common/EmptyState';
import { ALL_BRANCHES, InlineBranchPicker } from '../components/common/InlineBranchPicker';
import { FilterChips } from '../components/common/FilterChips';
import { inventoryService } from '../services/api/inventoryService';
import { StockTransferNote } from '../types';
import { formatCurrency, formatDateTime, isToday, isWithinLastDays } from '../utils/format';

type DateFilter = 'ALL' | 'TODAY' | 'THIS_WEEK' | 'RANGE';

const DATE_OPTIONS: { key: DateFilter; label: string }[] = [
  { key: 'ALL', label: 'Tất cả' },
  { key: 'TODAY', label: 'Hôm nay' },
  { key: 'THIS_WEEK', label: 'Tuần này' },
];

const WEEKDAY_LABELS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const pad = (value: number) => (value < 10 ? `0${value}` : `${value}`);
const dateKeyOf = (value: string | Date): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
const displayDateKey = (key: string): string => {
  const [year, month, day] = key.split('-');
  return `${day}/${month}/${year}`;
};

const matchesDate = (
  createdAt: string,
  filter: DateFilter,
  rangeFrom: string | null,
  rangeTo: string | null
): boolean => {
  if (filter === 'TODAY') return isToday(createdAt);
  if (filter === 'THIS_WEEK') return isWithinLastDays(createdAt, 7);
  if (filter === 'RANGE') {
    const key = dateKeyOf(createdAt);
    if (!key) return false;
    const start = rangeFrom && rangeTo && rangeFrom > rangeTo ? rangeTo : rangeFrom;
    const end = rangeFrom && rangeTo && rangeFrom > rangeTo ? rangeFrom : rangeTo;
    if (start && key < start) return false;
    if (end && key > end) return false;
    return !!start || !!end;
  }
  return true;
};

/**
 * Lịch sử phiếu nhập kho: chỉ các phiếu đã lưu và đã cộng tồn kho.
 * Phiếu đang làm dở nằm ở màn "Nháp phiếu nhập".
 */
export default function PurchaseHistoryScreen() {
  const { currentBranch, allBranches, can } = useApp();
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [branchFilter, setBranchFilter] = useState(currentBranch.id);
  const [dateFilter, setDateFilter] = useState<DateFilter>('ALL');
  const [rangeFrom, setRangeFrom] = useState<string | null>(null);
  const [rangeTo, setRangeTo] = useState<string | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarTarget, setCalendarTarget] = useState<'from' | 'to'>('from');
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [receipts, setReceipts] = useState<StockTransferNote[]>([]);

  const loadReceipts = useCallback(async () => {
    try {
      const data = await inventoryService.getTransfers(
        branchFilter === ALL_BRANCHES ? undefined : branchFilter
      );
      setReceipts(
        data
          .filter((note) => note.type === 'IMPORT' && note.status === 'RECEIVED')
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      );
    } catch {
      // Không tải được lịch sử: giữ danh sách hiện có.
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [branchFilter]);

  useFocusEffect(
    useCallback(() => {
      void loadReceipts();
    }, [loadReceipts])
  );

  const branchNameOf = useCallback(
    (branchId?: string) => allBranches.find((branch) => branch.id === branchId)?.name ?? 'Không xác định',
    [allBranches]
  );

  const keyword = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    const byDate = receipts.filter((note) =>
      matchesDate(note.createdAt, dateFilter, rangeFrom, rangeTo)
    );
    if (!keyword) return byDate;
    return byDate.filter(
      (note) =>
        note.code.toLowerCase().includes(keyword) ||
        (note.receiverName ?? '').toLowerCase().includes(keyword) ||
        note.items.some((item) => item.itemName.toLowerCase().includes(keyword))
    );
  }, [dateFilter, keyword, rangeFrom, rangeTo, receipts]);

  const calendarCells = useMemo(() => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: (number | null)[] = [];
    for (let i = 0; i < firstWeekday; i += 1) cells.push(null);
    for (let day = 1; day <= daysInMonth; day += 1) cells.push(day);
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [calendarMonth]);

  const openCalendar = () => {
    const target: 'from' | 'to' = rangeFrom && !rangeTo ? 'to' : 'from';
    const current = target === 'from' ? rangeFrom : rangeTo;
    const base = current ? new Date(`${current}T00:00:00`) : new Date();
    setCalendarTarget(target);
    setCalendarMonth(new Date(base.getFullYear(), base.getMonth(), 1));
    setCalendarOpen(true);
  };

  const selectCalendarTarget = (target: 'from' | 'to') => {
    const current = target === 'from' ? rangeFrom : rangeTo;
    const base = current ? new Date(`${current}T00:00:00`) : new Date();
    setCalendarTarget(target);
    setCalendarMonth(new Date(base.getFullYear(), base.getMonth(), 1));
  };

  const selectCalendarDate = (day: number) => {
    const key = `${calendarMonth.getFullYear()}-${pad(calendarMonth.getMonth() + 1)}-${pad(day)}`;
    if (calendarTarget === 'from') setRangeFrom(key);
    else setRangeTo(key);
    setDateFilter('RANGE');
  };

  const clearSelectedDate = () => {
    setRangeFrom(null);
    setRangeTo(null);
    if (dateFilter === 'RANGE') setDateFilter('ALL');
  };

  const totalUnits = filtered.reduce(
    (sum, note) => sum + note.items.reduce((itemSum, item) => itemSum + item.quantity, 0),
    0
  );
  const totalAmount = filtered.reduce(
    (sum, note) =>
      sum + note.items.reduce((itemSum, item) => itemSum + item.quantity * (item.importPrice ?? 0), 0),
    0
  );
  const showMoney = totalAmount > 0;

  const onRefresh = async () => {
    setRefreshing(true);
    await loadReceipts();
  };

  const openReceipt = (noteId: string) => {
    if (!can('import')) return;
    router.push({ pathname: '/purchase-receipt', params: { editId: noteId } });
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} activeOpacity={0.7} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={22} color={Colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.headerText}>
          <Text style={styles.headerTitle}>Lịch sử nhập hàng</Text>
          <InlineBranchPicker
            value={branchFilter}
            onSelect={setBranchFilter}
            includeAll
            allLabel="Tất cả chi nhánh"
            allowNonAdmin
          />
        </View>
      </View>

      <View style={styles.searchBox}>
        <Ionicons name="search-outline" size={18} color={Colors.textMuted} />
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder="Tìm theo mã phiếu, mặt hàng, người nhận"
          placeholderTextColor={Colors.textMuted}
          autoCorrect={false}
        />
        {!!query && (
          <TouchableOpacity hitSlop={8} onPress={() => setQuery('')}>
            <Ionicons name="close-circle" size={18} color={Colors.textMuted} />
          </TouchableOpacity>
        )}
      </View>

      <FilterChips
        options={DATE_OPTIONS}
        selected={dateFilter}
        onSelect={(key) => {
          setDateFilter(key);
          setRangeFrom(null);
          setRangeTo(null);
        }}
        variant="solid"
      />

      <View style={styles.datePickerRow}>
        <TouchableOpacity
          style={[styles.datePickerBtn, dateFilter === 'RANGE' && styles.datePickerBtnActive]}
          activeOpacity={0.8}
          onPress={openCalendar}
        >
          <Ionicons
            name="calendar-outline"
            size={17}
            color={dateFilter === 'RANGE' ? Colors.primary : Colors.textSecondary}
          />
          <Text
            style={[
              styles.datePickerText,
              dateFilter === 'RANGE' && styles.datePickerTextActive,
            ]}
            numberOfLines={1}
          >
            {rangeFrom && rangeTo
              ? `${displayDateKey(rangeFrom)} - ${displayDateKey(rangeTo)}`
              : rangeFrom
                ? `Từ ${displayDateKey(rangeFrom)}`
                : rangeTo
                  ? `Đến ${displayDateKey(rangeTo)}`
                  : 'Chọn khoảng ngày'}
          </Text>
          <Ionicons name="chevron-down" size={16} color={Colors.textMuted} />
        </TouchableOpacity>
        {(!!rangeFrom || !!rangeTo) && (
          <TouchableOpacity
            style={styles.clearDateBtn}
            activeOpacity={0.7}
            onPress={clearSelectedDate}
            hitSlop={6}
          >
            <Ionicons name="close" size={16} color={Colors.textSecondary} />
          </TouchableOpacity>
        )}
      </View>

      {filtered.length > 0 && (
        <View style={styles.summaryRow}>
          <Text style={styles.summaryText}>
            {filtered.length} phiếu · {totalUnits} đơn vị
            {showMoney ? ` · ${formatCurrency(totalAmount)}` : ''}
          </Text>
        </View>
      )}

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />
        }
      >
        {filtered.length === 0 ? (
          <EmptyState
            icon="time-outline"
            title={
              loading
                ? 'Đang tải lịch sử…'
                : keyword || dateFilter !== 'ALL'
                  ? 'Không tìm thấy phiếu phù hợp'
                  : 'Chưa có phiếu nhập nào'
            }
            description={
              keyword || dateFilter !== 'ALL'
                ? 'Thử từ khoá khác hoặc xoá bộ lọc.'
                : 'Phiếu đã lưu và cộng tồn kho sẽ xuất hiện ở đây.'
            }
          />
        ) : (
          filtered.map((note) => {
            const units = note.items.reduce((sum, item) => sum + item.quantity, 0);
            const amount = note.items.reduce(
              (sum, item) => sum + item.quantity * (item.importPrice ?? 0),
              0
            );
            return (
              <View key={note.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <View style={styles.codeWrap}>
                    <View style={styles.iconBox}>
                      <Ionicons name="download-outline" size={16} color={Colors.primary} />
                    </View>
                    <View>
                      <Text style={styles.code} numberOfLines={1} ellipsizeMode="tail">{note.code}</Text>
                      <Text style={styles.metaMuted}>{formatDateTime(note.createdAt)}</Text>
                    </View>
                  </View>
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>Đã nhập kho</Text>
                  </View>
                </View>

                <Text style={styles.metaLine}>Nhập về {branchNameOf(note.toBranchId)}</Text>
                <Text style={styles.metaMuted}>
                  Người nhận: {note.receiverName ?? note.handledByName ?? note.createdByName}
                </Text>
                <Text style={styles.metaMuted}>
                  {note.items.length} mặt hàng · {units} đơn vị
                  {amount > 0 ? ` · ${formatCurrency(amount)}` : ''}
                </Text>

                <View style={styles.itemList}>
                  {note.items.slice(0, 3).map((item) => (
                    <Text key={item.itemId} style={styles.itemText} numberOfLines={1}>
                      • {item.itemName} ×{item.quantity} {item.unit}
                      {item.importPrice != null ? ` · ${formatCurrency(item.importPrice)}` : ''}
                    </Text>
                  ))}
                  {note.items.length > 3 && (
                    <Text style={styles.itemMore}>+{note.items.length - 3} mặt hàng khác</Text>
                  )}
                </View>

                {can('import') && (
                  <TouchableOpacity style={styles.openBtn} activeOpacity={0.8} onPress={() => openReceipt(note.id)}>
                    <Ionicons name="create-outline" size={15} color={Colors.primary} />
                    <Text style={styles.openText}>Xem / sửa phiếu</Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          })
        )}
        <View style={styles.bottomSpacer} />
      </ScrollView>

      <Modal
        visible={calendarOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setCalendarOpen(false)}
      >
        <View style={styles.calendarOverlay}>
          <View style={styles.calendarCard}>
            <View style={styles.calendarHeader}>
              <TouchableOpacity
                style={styles.calendarNavBtn}
                activeOpacity={0.7}
                onPress={() =>
                  setCalendarMonth(
                    (prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1)
                  )
                }
              >
                <Ionicons name="chevron-back" size={20} color={Colors.textPrimary} />
              </TouchableOpacity>
              <Text style={styles.calendarTitle}>
                Tháng {calendarMonth.getMonth() + 1}/{calendarMonth.getFullYear()}
              </Text>
              <TouchableOpacity
                style={styles.calendarNavBtn}
                activeOpacity={0.7}
                onPress={() =>
                  setCalendarMonth(
                    (prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1)
                  )
                }
              >
                <Ionicons name="chevron-forward" size={20} color={Colors.textPrimary} />
              </TouchableOpacity>
            </View>

            <View style={styles.rangeTabs}>
              <TouchableOpacity
                style={[styles.rangeTab, calendarTarget === 'from' && styles.rangeTabActive]}
                activeOpacity={0.8}
                onPress={() => selectCalendarTarget('from')}
              >
                <Text style={styles.rangeTabLabel}>Từ ngày</Text>
                <Text
                  style={[
                    styles.rangeTabValue,
                    calendarTarget === 'from' && styles.rangeTabValueActive,
                  ]}
                >
                  {rangeFrom ? displayDateKey(rangeFrom) : 'Chọn ngày'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.rangeTab, calendarTarget === 'to' && styles.rangeTabActive]}
                activeOpacity={0.8}
                onPress={() => selectCalendarTarget('to')}
              >
                <Text style={styles.rangeTabLabel}>Đến ngày</Text>
                <Text
                  style={[
                    styles.rangeTabValue,
                    calendarTarget === 'to' && styles.rangeTabValueActive,
                  ]}
                >
                  {rangeTo ? displayDateKey(rangeTo) : 'Chọn ngày'}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.weekdayRow}>
              {WEEKDAY_LABELS.map((label) => (
                <Text key={label} style={styles.weekdayText}>
                  {label}
                </Text>
              ))}
            </View>

            <View style={styles.calendarGrid}>
              {calendarCells.map((day, index) => {
                if (day === null) {
                  return <View key={`empty-${index}`} style={styles.calendarCell} />;
                }
                const key = `${calendarMonth.getFullYear()}-${pad(calendarMonth.getMonth() + 1)}-${pad(day)}`;
                const isSelected = rangeFrom === key || rangeTo === key;
                const isCurrentDay = dateKeyOf(new Date()) === key;
                return (
                  <View key={key} style={styles.calendarCell}>
                    <TouchableOpacity
                      style={[
                        styles.calendarDay,
                        isCurrentDay && !isSelected && styles.calendarDayToday,
                        isSelected && styles.calendarDaySelected,
                      ]}
                      activeOpacity={0.75}
                      onPress={() => selectCalendarDate(day)}
                    >
                      <Text
                        style={[
                          styles.calendarDayText,
                          isCurrentDay && !isSelected && styles.calendarDayTextToday,
                          isSelected && styles.calendarDayTextSelected,
                        ]}
                      >
                        {day}
                      </Text>
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>

            <TouchableOpacity
              style={styles.calendarCloseBtn}
              activeOpacity={0.8}
              onPress={() => setCalendarOpen(false)}
            >
              <Text style={styles.calendarCloseText}>Xong</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, marginLeft: 4 },
  headerTitle: { fontSize: 21, fontWeight: '800', color: Colors.textPrimary, letterSpacing: -0.4 },
  headerSubtitle: { fontSize: 12, color: Colors.textSecondary, marginTop: 2 },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, height: 46, paddingHorizontal: 12, borderRadius: 14, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border },
  searchInput: { flex: 1, fontSize: 13, color: Colors.textPrimary, padding: 0 },
  datePickerRow: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, marginBottom: 10, gap: 8 },
  datePickerBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 42, paddingHorizontal: 12, borderRadius: 12, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border },
  datePickerBtnActive: { backgroundColor: Colors.primaryLight, borderColor: Colors.primaryBorder },
  datePickerText: { fontSize: 13, fontWeight: '600', color: Colors.textSecondary },
  datePickerTextActive: { color: Colors.primary, fontWeight: '700' },
  clearDateBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border },
  summaryRow: { paddingHorizontal: 18, paddingTop: 10 },
  summaryText: { fontSize: 12, fontWeight: '600', color: Colors.textSecondary },
  content: { paddingHorizontal: 16, paddingTop: 10 },
  card: { backgroundColor: Colors.surface, borderRadius: 16, borderWidth: 1, borderColor: Colors.border, padding: 14, marginBottom: 10 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  codeWrap: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  iconBox: { width: 32, height: 32, borderRadius: 9, backgroundColor: Colors.primaryLight, alignItems: 'center', justifyContent: 'center' },
  code: { fontSize: 14, fontWeight: '700', color: Colors.textPrimary },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: Colors.statusSuccessBg, marginLeft: 8 },
  badgeText: { fontSize: 11, fontWeight: '700', color: Colors.statusSuccess },
  metaLine: { fontSize: 12, fontWeight: '600', color: Colors.textPrimary },
  metaMuted: { fontSize: 11, color: Colors.textSecondary, marginTop: 3 },
  itemList: { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: Colors.borderLight },
  itemText: { fontSize: 12, color: Colors.textPrimary, paddingVertical: 2 },
  itemMore: { fontSize: 11, color: Colors.textMuted, marginTop: 2 },
  openBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 40, marginTop: 10, borderRadius: 12, borderWidth: 1, borderColor: Colors.primaryBorder, backgroundColor: '#F4FAF6' },
  openText: { fontSize: 13, fontWeight: '700', color: Colors.primary },
  bottomSpacer: { height: 12 },
  calendarOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  calendarCard: { width: '100%', backgroundColor: Colors.surface, borderRadius: 18, padding: 16 },
  calendarHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  calendarNavBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: Colors.background },
  calendarTitle: { fontSize: 16, fontWeight: '800', color: Colors.textPrimary },
  rangeTabs: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  rangeTab: { flex: 1, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 12, backgroundColor: Colors.background, borderWidth: 1, borderColor: Colors.border },
  rangeTabActive: { backgroundColor: Colors.primaryLight, borderColor: Colors.primaryBorder },
  rangeTabLabel: { fontSize: 11, fontWeight: '600', color: Colors.textSecondary },
  rangeTabValue: { fontSize: 13, fontWeight: '700', color: Colors.textPrimary, marginTop: 2 },
  rangeTabValueActive: { color: Colors.primary },
  weekdayRow: { flexDirection: 'row', marginBottom: 6 },
  weekdayText: { width: '14.2857%', textAlign: 'center', fontSize: 11, fontWeight: '700', color: Colors.textMuted },
  calendarGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  calendarCell: { width: '14.2857%', alignItems: 'center', paddingVertical: 4 },
  calendarDay: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  calendarDayToday: { borderWidth: 1, borderColor: Colors.primaryBorder },
  calendarDaySelected: { backgroundColor: Colors.primary },
  calendarDayText: { fontSize: 13, fontWeight: '600', color: Colors.textPrimary },
  calendarDayTextToday: { color: Colors.primary, fontWeight: '700' },
  calendarDayTextSelected: { color: '#FFFFFF', fontWeight: '700' },
  calendarCloseBtn: { height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: Colors.background, marginTop: 12 },
  calendarCloseText: { fontSize: 14, fontWeight: '700', color: Colors.textSecondary },
});
