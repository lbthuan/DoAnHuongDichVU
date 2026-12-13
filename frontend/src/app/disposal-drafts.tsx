import React, { useCallback, useMemo, useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../constants/Colors';
import { EmptyState } from '../components/common/EmptyState';
import { inventoryService } from '../services/api/inventoryService';
import type { DisposalDraft } from '../services/api/inventoryService';
import { formatDateTime } from '../utils/format';

/**
 * Nháp phiếu hủy hàng hết hạn: phiếu đang làm dở, **chưa** trừ tồn kho.
 * Bấm mở để làm tiếp, hoặc xoá nháp. Ảnh minh chứng phải thêm lại khi làm tiếp.
 */
export default function DisposalDraftsScreen() {
  const [drafts, setDrafts] = useState<DisposalDraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try {
      setDrafts(await inventoryService.getDisposalDrafts());
    } catch {
      // Không tải được nháp: giữ danh sách hiện có.
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const keyword = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!keyword) return drafts;
    return drafts.filter(
      (draft) =>
        draft.productName.toLowerCase().includes(keyword) ||
        draft.sku.toLowerCase().includes(keyword)
    );
  }, [drafts, keyword]);

  const openDraft = (draft: DisposalDraft) => {
    router.push({
      pathname: '/cancel-expired-product',
      params: { sku: draft.sku, branchId: draft.branchId, draftId: draft.id },
    });
  };

  const removeDraft = async (draftId: string) => {
    try {
      await inventoryService.removeDisposalDraft(draftId);
      setDrafts((current) => current.filter((draft) => draft.id !== draftId));
    } catch {
      Alert.alert('Chưa xoá được nháp', 'Vui lòng kiểm tra kết nối và thử lại.');
    }
  };

  const confirmRemove = (draft: DisposalDraft) => {
    Alert.alert('Huỷ nháp này?', `${draft.productName} ×${draft.quantity} ${draft.unit}`, [
      { text: 'Giữ lại', style: 'cancel' },
      { text: 'Huỷ nháp', style: 'destructive', onPress: () => void removeDraft(draft.id) },
    ]);
  };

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
          <Text style={styles.headerTitle}>Nháp hủy hàng</Text>
          <Text style={styles.headerSubtitle}>{drafts.length} nháp · chưa trừ tồn kho</Text>
        </View>
      </View>

      <View style={styles.searchBox}>
        <Ionicons name="search-outline" size={18} color={Colors.textMuted} />
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder="Tìm theo tên hàng hoặc SKU"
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
            icon="document-text-outline"
            title={loading ? 'Đang tải nháp…' : keyword ? 'Không tìm thấy nháp phù hợp' : 'Không có nháp nào'}
            description={
              keyword
                ? 'Thử từ khoá khác hoặc xoá bộ lọc.'
                : 'Phiếu hủy bạn nhập dở sẽ được lưu ở đây để làm tiếp.'
            }
          />
        ) : (
          filtered.map((draft) => (
            <View key={draft.id} style={styles.card}>
              <View style={styles.cardHeader}>
                <View style={styles.codeWrap}>
                  <View style={styles.iconBox}>
                    <Ionicons name="document-text-outline" size={16} color={Colors.warningOrange} />
                  </View>
                  <View style={styles.titleWrap}>
                    <Text style={styles.productName} numberOfLines={1}>{draft.productName}</Text>
                    <Text style={styles.metaMuted}>{draft.sku} · {draft.branchName}</Text>
                  </View>
                </View>
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>Chưa hủy</Text>
                </View>
              </View>

              <Text style={styles.quantity}>Hủy {draft.quantity} {draft.unit}</Text>
              {!!draft.note && <Text style={styles.note}>Ghi chú: {draft.note}</Text>}
              <Text style={styles.metaMuted}>Cập nhật {formatDateTime(draft.updatedAt)}</Text>

              <View style={styles.actions}>
                <TouchableOpacity
                  style={styles.trashBtn}
                  activeOpacity={0.8}
                  onPress={() => confirmRemove(draft)}
                  accessibilityLabel="Huỷ nháp"
                >
                  <Ionicons name="trash-outline" size={16} color="#DC2626" />
                </TouchableOpacity>
                <TouchableOpacity style={styles.openBtn} activeOpacity={0.85} onPress={() => openDraft(draft)}>
                  <Text style={styles.openText}>Làm tiếp</Text>
                </TouchableOpacity>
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
  titleWrap: { flex: 1 },
  iconBox: { width: 32, height: 32, borderRadius: 9, backgroundColor: Colors.warningBg, alignItems: 'center', justifyContent: 'center' },
  productName: { fontSize: 14, fontWeight: '700', color: Colors.textPrimary },
  metaMuted: { fontSize: 11, color: Colors.textSecondary, marginTop: 3 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: Colors.warningBg, marginLeft: 8 },
  badgeText: { fontSize: 11, fontWeight: '700', color: '#92400E' },
  quantity: { fontSize: 13, fontWeight: '700', color: '#B8322A' },
  note: { fontSize: 11, color: Colors.textPrimary, marginTop: 4 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 },
  trashBtn: { width: 42, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FEF2F2' },
  openBtn: { flex: 1, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primary },
  openText: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },
  bottomSpacer: { height: 12 },
});
