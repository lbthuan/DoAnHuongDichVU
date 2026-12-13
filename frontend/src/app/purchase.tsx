import React, { useCallback, useMemo, useState } from 'react';
import {
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { Colors } from '../constants/Colors';
import { productImage } from '../constants/productImages';
import { useApp } from '../context/AppContext';
import { formatCurrency } from '../utils/format';
import { purchaseDraftService } from '../services/api/purchaseDraftService';
import { getLastImportPrice } from '../components/purchase/ItemPickerModal';

/**
 * Bước 1 của luồng nhập hàng: chọn mặt hàng cần nhập.
 * Bấm dấu cộng (trên đầu trang hoặc trên từng sản phẩm) để mở phiếu nhập kho.
 */
export default function PurchaseEntryScreen() {
  const { currentBranch, inventory, can } = useApp();
  const canViewPrices = can('pricing');
  const [query, setQuery] = useState('');

  const branchItems = useMemo(
    () => inventory.filter((item) => item.branchId === currentBranch.id),
    [inventory, currentBranch.id]
  );

  const keyword = query.trim().toLowerCase();

  /** Số nháp phiếu nhập đã lưu trên server — hiện cạnh nút "Nháp phiếu nhập". */
  const [draftCount, setDraftCount] = useState(0);

  const loadDrafts = useCallback(async () => {
    try {
      setDraftCount((await purchaseDraftService.list()).length);
    } catch {
      // Không tải được nháp: vẫn dùng được phần nhập hàng bên dưới.
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadDrafts();
    }, [loadDrafts])
  );

  const matches = useMemo(
    () =>
      branchItems.filter(
        (item) =>
          !keyword ||
          item.name.toLowerCase().includes(keyword) ||
          item.sku.toLowerCase().includes(keyword)
      ),
    [branchItems, keyword]
  );

  const notFound = keyword.length > 0 && matches.length === 0;
  const list = notFound ? branchItems : matches;

  const openReceipt = (params?: { sku?: string; newName?: string }) => {
    if (params) {
      router.push({ pathname: '/purchase-receipt', params });
      return;
    }
    router.push('/purchase-receipt');
  };

  const leave = () => {
    if (router.canDismiss()) {
      router.dismissAll();
      return;
    }
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace('/');
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} activeOpacity={0.7} onPress={leave}>
          <Ionicons name="chevron-back" size={20} color={Colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.headerText}>
          <Text style={styles.headerTitle}>Nhập hàng</Text>
          <Text style={styles.headerSubtitle}>Tìm tên hoặc quét mã vạch</Text>
        </View>
        <TouchableOpacity style={styles.addBtn} activeOpacity={0.85} onPress={() => openReceipt()}>
          <Ionicons name="add" size={22} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.searchRow}>
          <View style={styles.searchBox}>
            <Ionicons name="search-outline" size={18} color={Colors.textMuted} />
            <TextInput
              style={styles.searchInput}
              value={query}
              onChangeText={setQuery}
              placeholder="Tìm sản phẩm theo tên hoặc mã"
              placeholderTextColor={Colors.textMuted}
            />
            {!!query && (
              <TouchableOpacity hitSlop={8} onPress={() => setQuery('')}>
                <Ionicons name="close-circle" size={18} color={Colors.textMuted} />
              </TouchableOpacity>
            )}
          </View>
          <TouchableOpacity style={styles.scanBtn} activeOpacity={0.85} onPress={() => {}}>
            <Ionicons name="scan-outline" size={20} color="#FFFFFF" />
          </TouchableOpacity>
        </View>

        <View style={styles.navRow}>
          <TouchableOpacity
            style={styles.navCard}
            activeOpacity={0.85}
            onPress={() => router.push('/purchase-history')}
          >
            <View style={styles.navIcon}>
              <Ionicons name="time-outline" size={18} color={Colors.primary} />
            </View>
            <View style={styles.navTextCol}>
              <Text style={styles.navTitle}>Lịch sử nhập</Text>
              <Text style={styles.navDesc}>Phiếu đã nhập kho</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.navCard}
            activeOpacity={0.85}
            onPress={() => router.push('/purchase-drafts')}
          >
            <View style={[styles.navIcon, styles.navIconWarn]}>
              <Ionicons name="document-text-outline" size={18} color={Colors.warningOrange} />
            </View>
            <View style={styles.navTextCol}>
              <Text style={styles.navTitle}>Nháp phiếu nhập</Text>
              <Text style={styles.navDesc}>
                {draftCount > 0 ? `${draftCount} nháp · chưa nhập kho` : 'Chưa có nháp'}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
          </TouchableOpacity>
        </View>

        {notFound && (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIcon}>
              <Ionicons name="search-outline" size={26} color={Colors.primary} />
            </View>
            <Text style={styles.emptyTitle}>Chưa có “{query.trim()}” trong kho</Text>
            <Text style={styles.emptyDesc}>
              {canViewPrices
                ? 'Tạo sản phẩm mới để nhập hàng: điền tên, ảnh, mã vạch và nhà cung cấp.'
                : 'Bạn có thể nhập các sản phẩm đã có trong danh mục.'}
            </Text>
            {canViewPrices && (
              <TouchableOpacity
                style={styles.createBtn}
                activeOpacity={0.85}
                onPress={() => openReceipt({ newName: query.trim() })}
              >
                <Ionicons name="add" size={16} color="#FFFFFF" />
                <Text style={styles.createText}>Tạo sản phẩm mới</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {list.length > 0 && (
          <>
            <View style={styles.listHeader}>
              <Text style={styles.listTitle}>
                {notFound ? 'Sản phẩm đã có trong kho' : 'Sản phẩm trong kho'}
              </Text>
              <Text style={styles.listMeta}>Chỉ cần nhập số lượng</Text>
            </View>

            <View style={styles.listCard}>
              {list.map((item) => {
                const importPrice = canViewPrices ? getLastImportPrice(item) : undefined;
                return (
                  <TouchableOpacity
                    key={item.id}
                    style={styles.row}
                    activeOpacity={0.75}
                    onPress={() => openReceipt({ sku: item.sku })}
                  >
                    <ItemThumb sku={item.sku} />
                    <View style={styles.rowInfo}>
                      <Text style={styles.rowName} numberOfLines={1}>
                        {item.name}
                      </Text>
                      <Text style={styles.rowMeta} numberOfLines={1}>
                        Tồn kho: {item.currentStock} ·{' '}
                        {importPrice === undefined
                          ? canViewPrices
                            ? 'Chưa có giá nhập'
                            : 'Giá nhập ẩn'
                          : `Giá nhập gần nhất ${formatCurrency(importPrice)}`}
                      </Text>
                    </View>
                    <View style={styles.rowAdd}>
                      <Ionicons name="add" size={18} color={Colors.primary} />
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        )}

        <View style={styles.infoBox}>
          <Ionicons name="information-circle-outline" size={20} color={Colors.primary} />
          <View style={styles.infoTextCol}>
            <Text style={styles.infoTitle}>Quét mã vạch để nhập nhanh</Text>
            <Text style={styles.infoDesc}>
              Mã đã có sẽ tự thêm vào phiếu. Mã chưa có sẽ mở form tạo sản phẩm mới và điền
              sẵn mã vạch.
            </Text>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const ItemThumb: React.FC<{ sku: string }> = ({ sku }) => {
  const source = productImage(sku);
  if (!source) {
    return (
      <View style={[styles.thumb, styles.thumbEmpty]}>
        <Ionicons name="cube-outline" size={18} color={Colors.textMuted} />
      </View>
    );
  }
  return <Image source={source} style={styles.thumb} resizeMode="cover" />;
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  flex: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 14,
  },
  backBtn: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: Colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  headerText: {
    flex: 1,
    marginLeft: 12,
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: Colors.textPrimary,
    letterSpacing: -0.5,
  },
  headerSubtitle: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  addBtn: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  searchRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  searchBox: {
    flex: 1,
    height: 46,
    borderRadius: 14,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    color: Colors.textPrimary,
    padding: 0,
  },
  scanBtn: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyCard: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    paddingHorizontal: 16,
    paddingVertical: 20,
    alignItems: 'center',
    marginBottom: 18,
  },
  emptyIcon: {
    width: 54,
    height: 54,
    borderRadius: 18,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.textPrimary,
    textAlign: 'center',
    marginTop: 12,
  },
  emptyDesc: {
    fontSize: 12,
    color: Colors.textSecondary,
    textAlign: 'center',
    lineHeight: 17,
    marginTop: 6,
  },
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
    borderRadius: 12,
    backgroundColor: Colors.primary,
    paddingHorizontal: 18,
    marginTop: 14,
  },
  createText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  listTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  listMeta: {
    fontSize: 11,
    color: Colors.textMuted,
  },
  listCard: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
  },
  navRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 16,
  },
  navCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  navIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navIconWarn: {
    backgroundColor: Colors.warningBg,
  },
  navTextCol: {
    flex: 1,
  },
  navTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  navDesc: {
    fontSize: 10,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  thumb: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
  },
  thumbEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowInfo: {
    flex: 1,
  },
  rowName: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  rowMeta: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 3,
  },
  rowAdd: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoBox: {
    flexDirection: 'row',
    gap: 10,
    backgroundColor: Colors.primaryLight,
    borderRadius: 16,
    padding: 14,
    marginTop: 18,
  },
  infoTextCol: {
    flex: 1,
  },
  infoTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primary,
  },
  infoDesc: {
    fontSize: 11,
    color: Colors.textSecondary,
    lineHeight: 16,
    marginTop: 3,
  },
});
