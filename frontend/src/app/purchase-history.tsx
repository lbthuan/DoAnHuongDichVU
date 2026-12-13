import React, { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../constants/Colors';
import { useApp } from '../context/AppContext';
import { EmptyState } from '../components/common/EmptyState';
import { formatCurrency, formatDateTime } from '../utils/format';

/**
 * Lịch sử phiếu nhập kho: chỉ các phiếu đã lưu và đã cộng tồn kho.
 * Phiếu đang làm dở nằm ở màn "Nháp phiếu nhập".
 */
export default function PurchaseHistoryScreen() {
  const { transfers, allBranches, refreshAll, can } = useApp();
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void refreshAll();
    }, [refreshAll])
  );

  const branchNameOf = useCallback(
    (branchId?: string) => allBranches.find((branch) => branch.id === branchId)?.name ?? 'Không xác định',
    [allBranches]
  );

  const receipts = useMemo(
    () =>
      transfers
        .filter((note) => note.type === 'IMPORT' && note.status === 'RECEIVED')
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [transfers]
  );

  const keyword = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!keyword) return receipts;
    return receipts.filter(
      (note) =>
        note.code.toLowerCase().includes(keyword) ||
        (note.receiverName ?? '').toLowerCase().includes(keyword) ||
        note.items.some((item) => item.itemName.toLowerCase().includes(keyword))
    );
  }, [keyword, receipts]);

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
    try {
      await refreshAll();
    } finally {
      setRefreshing(false);
    }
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
          <Text style={styles.headerSubtitle}>{receipts.length} phiếu đã nhập kho</Text>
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
            title={keyword ? 'Không tìm thấy phiếu phù hợp' : 'Chưa có phiếu nhập nào'}
            description={
              keyword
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
});
