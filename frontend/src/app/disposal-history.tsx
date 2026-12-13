import React, { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../constants/Colors';
import { EmptyState } from '../components/common/EmptyState';
import { useApp } from '../context/AppContext';
import { inventoryService } from '../services/api/inventoryService';
import type { ExpiredDisposal } from '../services/api/inventoryService';
import { formatDateTime } from '../utils/format';

/**
 * Lịch sử hủy hàng hết hạn của chi nhánh: mỗi phiếu đã trừ tồn kho.
 * Bấm vào phiếu để xem ảnh minh chứng.
 */
export default function DisposalHistoryScreen() {
  const { currentBranch } = useApp();
  const [disposals, setDisposals] = useState<ExpiredDisposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');

  // Chỉ phụ thuộc vào id chi nhánh (không phải cả object currentBranch) để useCallback
  // giữ nguyên tham chiếu giữa các lần render — React Compiler mới giữ được memoization.
  const branchId = currentBranch?.id;

  const load = useCallback(async () => {
    try {
      setDisposals(await inventoryService.getExpiredDisposals({ branchId, limit: 100 }));
    } catch {
      // Không tải được lịch sử: giữ danh sách hiện có.
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [branchId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const keyword = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!keyword) return disposals;
    return disposals.filter(
      (disposal) =>
        disposal.code.toLowerCase().includes(keyword) ||
        disposal.productName.toLowerCase().includes(keyword) ||
        disposal.sku.toLowerCase().includes(keyword)
    );
  }, [disposals, keyword]);

  const totalQuantity = useMemo(
    () => filtered.reduce((sum, disposal) => sum + disposal.quantity, 0),
    [filtered]
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} activeOpacity={0.7} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={22} color={Colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.headerText}>
          <Text style={styles.headerTitle}>Lịch sử hủy hàng</Text>
          <Text style={styles.headerSubtitle}>
            {filtered.length} phiếu · {totalQuantity} đơn vị đã hủy
          </Text>
        </View>
      </View>

      <View style={styles.searchBox}>
        <Ionicons name="search-outline" size={18} color={Colors.textMuted} />
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder="Tìm theo mã phiếu, tên hàng hoặc SKU"
          placeholderTextColor={Colors.textMuted}
          autoCorrect={false}
        />
        {!!query && (
          <TouchableOpacity hitSlop={8} onPress={() => setQuery('')}>
            <Ionicons name="close-circle" size={18} color={Colors.textMuted} />
          </TouchableOpacity>
        )}
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />
        }
      >
        {filtered.length === 0 ? (
          <EmptyState
            icon="trash-outline"
            title={loading ? 'Đang tải lịch sử…' : keyword ? 'Không tìm thấy phiếu phù hợp' : 'Chưa có phiếu hủy nào'}
            description={
              keyword
                ? 'Thử từ khoá khác hoặc xoá bộ lọc.'
                : 'Kéo sản phẩm vào ô "Hủy hàng hết hạn" để tạo phiếu đầu tiên.'
            }
          />
        ) : (
          filtered.map((disposal) => (
            <View key={disposal.id} style={styles.card}>
              <View style={styles.cardHeader}>
                <View style={styles.codeWrap}>
                  <View style={styles.iconBox}>
                    <Ionicons name="trash-outline" size={16} color="#B8322A" />
                  </View>
                  <View>
                    <Text style={styles.code}>{disposal.code}</Text>
                    <Text style={styles.metaMuted}>{formatDateTime(disposal.createdAt)}</Text>
                  </View>
                </View>
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>-{disposal.quantity} {disposal.unit}</Text>
                </View>
              </View>

              <Text style={styles.productName}>{disposal.productName}</Text>
              <Text style={styles.metaMuted}>
                {disposal.sku} · {disposal.branchName}
              </Text>
              {!!disposal.expiryDate && (
                <Text style={styles.metaMuted}>Hạn lô: {disposal.expiryDate}</Text>
              )}
              <Text style={styles.metaMuted}>Người hủy: {disposal.createdByName}</Text>
              {!!disposal.note && <Text style={styles.note}>Ghi chú: {disposal.note}</Text>}

              <View style={styles.actions}>
                <Text style={styles.evidenceText}>{disposal.evidenceCount} ảnh minh chứng</Text>
                {disposal.evidenceCount > 0 && (
                  <TouchableOpacity
                    style={styles.openBtn}
                    activeOpacity={0.85}
                    onPress={() =>
                      router.push({
                        pathname: '/disposal-evidence',
                        params: { id: disposal.id, code: disposal.code },
                      })
                    }
                  >
                    <Text style={styles.openText}>Xem ảnh</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          ))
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
  content: { paddingHorizontal: 16, paddingTop: 12 },
  card: { backgroundColor: Colors.surface, borderRadius: 16, borderWidth: 1, borderColor: Colors.border, padding: 14, marginBottom: 10 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  codeWrap: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  iconBox: { width: 32, height: 32, borderRadius: 9, backgroundColor: '#FFF0EE', alignItems: 'center', justifyContent: 'center' },
  code: { fontSize: 14, fontWeight: '700', color: Colors.textPrimary },
  metaMuted: { fontSize: 11, color: Colors.textSecondary, marginTop: 3 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: '#FFF0EE', marginLeft: 8 },
  badgeText: { fontSize: 11, fontWeight: '700', color: '#B8322A' },
  productName: { fontSize: 13, fontWeight: '700', color: Colors.textPrimary },
  note: { fontSize: 11, color: Colors.textPrimary, marginTop: 6 },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 },
  evidenceText: { fontSize: 11, color: Colors.textMuted },
  openBtn: { height: 34, paddingHorizontal: 14, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primary },
  openText: { fontSize: 12, fontWeight: '700', color: '#FFFFFF' },
  bottomSpacer: { height: 12 },
});
