import React, { useCallback, useMemo, useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../constants/Colors';
import { EmptyState } from '../components/common/EmptyState';
import { purchaseDraftService } from '../services/api/purchaseDraftService';
import type { PurchaseDraft } from '../services/api/purchaseDraftService';
import { formatDateTime } from '../utils/format';

/**
 * Nháp phiếu nhập: phiếu đang làm dở, **chưa** cộng tồn kho.
 * Bấm mở để nhập tiếp, hoặc xoá nháp.
 */
export default function PurchaseDraftsScreen() {
  const [drafts, setDrafts] = useState<PurchaseDraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try {
      setDrafts(await purchaseDraftService.list());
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
        draft.code.toLowerCase().includes(keyword) ||
        draft.lines.some((line) => (line.name ?? '').toLowerCase().includes(keyword))
    );
  }, [drafts, keyword]);

  const openDraft = (draftId: string) => {
    router.push({ pathname: '/purchase-receipt', params: { draftId } });
  };

  const removeDraft = async (draftId: string) => {
    try {
      await purchaseDraftService.remove(draftId);
      setDrafts((current) => current.filter((draft) => draft.id !== draftId));
    } catch {
      Alert.alert('Chưa xoá được nháp', 'Vui lòng kiểm tra kết nối và thử lại.');
    }
  };

  const confirmRemove = (draft: PurchaseDraft) => {
    Alert.alert(`Huỷ nháp ${draft.code}?`, 'Nháp này sẽ bị xoá khỏi danh sách đã lưu.', [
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
          <Text style={styles.headerTitle}>Nháp phiếu nhập</Text>
          <Text style={styles.headerSubtitle}>{drafts.length} nháp · chưa cộng tồn kho</Text>
        </View>
      </View>

      <View style={styles.searchBox}>
        <Ionicons name="search-outline" size={18} color={Colors.textMuted} />
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder="Tìm theo mã phiếu hoặc tên hàng"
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
                : 'Phiếu nhập bạn nhập dở sẽ được lưu ở đây để làm tiếp.'
            }
          />
        ) : (
          filtered.map((draft) => {
            const units = draft.lines.reduce((sum, line) => sum + line.quantity, 0);
            return (
              <View key={draft.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <View style={styles.codeWrap}>
                    <View style={styles.iconBox}>
                      <Ionicons name="document-text-outline" size={16} color={Colors.warningOrange} />
                    </View>
                    <View>
                      <Text style={styles.code}>{draft.code}</Text>
                      <Text style={styles.metaMuted}>Cập nhật {formatDateTime(draft.updatedAt)}</Text>
                    </View>
                  </View>
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>Chưa nhập kho</Text>
                  </View>
                </View>

                <Text style={styles.metaMuted}>
                  {draft.lines.length} mặt hàng · {units} đơn vị
                </Text>
                <View style={styles.itemList}>
                  {draft.lines.slice(0, 3).map((line) => (
                    <Text key={line.key} style={styles.itemText} numberOfLines={1}>
                      • {line.name} ×{line.quantity} {line.unit}
                    </Text>
                  ))}
                  {draft.lines.length > 3 && (
                    <Text style={styles.itemMore}>+{draft.lines.length - 3} mặt hàng khác</Text>
                  )}
                </View>

                <View style={styles.actions}>
                  <TouchableOpacity
                    style={styles.trashBtn}
                    activeOpacity={0.8}
                    onPress={() => confirmRemove(draft)}
                    accessibilityLabel="Huỷ nháp"
                  >
                    <Ionicons name="trash-outline" size={16} color="#DC2626" />
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.openBtn}
                    activeOpacity={0.85}
                    onPress={() => openDraft(draft.id)}
                  >
                    <Text style={styles.openText}>Nhập tiếp</Text>
                  </TouchableOpacity>
                </View>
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
  content: { paddingHorizontal: 16, paddingTop: 12 },
  card: { backgroundColor: Colors.surface, borderRadius: 16, borderWidth: 1, borderColor: Colors.border, padding: 14, marginBottom: 10 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  codeWrap: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  iconBox: { width: 32, height: 32, borderRadius: 9, backgroundColor: Colors.warningBg, alignItems: 'center', justifyContent: 'center' },
  code: { fontSize: 14, fontWeight: '700', color: Colors.textPrimary },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: Colors.warningBg, marginLeft: 8 },
  badgeText: { fontSize: 11, fontWeight: '700', color: '#92400E' },
  metaMuted: { fontSize: 11, color: Colors.textSecondary, marginTop: 3 },
  itemList: { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: Colors.borderLight },
  itemText: { fontSize: 12, color: Colors.textPrimary, paddingVertical: 2 },
  itemMore: { fontSize: 11, color: Colors.textMuted, marginTop: 2 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 },
  trashBtn: { width: 42, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FEF2F2' },
  openBtn: { flex: 1, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primary },
  openText: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },
  bottomSpacer: { height: 12 },
});
