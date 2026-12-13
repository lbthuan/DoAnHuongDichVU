import React, { useMemo, useState } from 'react';
import {
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  initialWindowMetrics,
  SafeAreaProvider,
  SafeAreaView,
} from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../constants/Colors';
import { useProductImage } from '../../hooks/useProductImage';
import { USE_MOCK } from '../../services/api';
import { useApp } from '../../context/AppContext';
import { InventoryItem } from '../../types';
import { formatCurrency } from '../../utils/format';

interface ItemPickerModalProps {
  branchId: string;
  existingSkus: string[];
  onClose: () => void;
  onPick: (item: InventoryItem) => void;
  onCreateNew: (name: string) => void;
}

/** Ước tính chỉ dùng ở chế độ mock; dữ liệu thật lấy từ phiếu nhập đã lưu. */
export const lastImportPrice = (price: number): number =>
  Math.max(1000, Math.round((price * 0.65) / 1000) * 1000);

export const getLastImportPrice = (item: InventoryItem): number | undefined =>
  item.lastImportPrice ?? (USE_MOCK ? lastImportPrice(item.price ?? 0) : undefined);

export const ItemPickerModal: React.FC<ItemPickerModalProps> = ({
  branchId,
  existingSkus,
  onClose,
  onPick,
  onCreateNew,
}) => {
  const { inventory, can } = useApp();
  /** Tạo sản phẩm mới chỉ cần quyền nhập hàng, không cần quyền xem giá. */
  const canCreateProduct = can('import');
  const [query, setQuery] = useState('');

  const existingKey = existingSkus.join('|');

  const branchItems = useMemo(() => {
    const added = existingKey ? existingKey.split('|') : [];
    return inventory.filter(
      (item) => item.branchId === branchId && !added.includes(item.sku)
    );
  }, [inventory, branchId, existingKey]);

  const keyword = query.trim().toLowerCase();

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

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
          <View style={styles.header}>
            <TouchableOpacity style={styles.backBtn} activeOpacity={0.7} onPress={onClose}>
              <Ionicons name="chevron-back" size={20} color={Colors.textPrimary} />
            </TouchableOpacity>
            <View style={styles.headerText}>
              <Text style={styles.headerTitle}>Nhập hàng</Text>
              <Text style={styles.headerSubtitle}>Tìm theo tên hoặc quét mã vạch</Text>
            </View>
            {canCreateProduct && (
              <TouchableOpacity
                style={styles.addBtn}
                activeOpacity={0.85}
                onPress={() => onCreateNew(query.trim())}
              >
                <Ionicons name="add" size={22} color="#FFFFFF" />
              </TouchableOpacity>
            )}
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

            {notFound && (
              <View style={styles.emptyCard}>
                <View style={styles.emptyIcon}>
                  <Ionicons name="search-outline" size={26} color={Colors.primary} />
                </View>
                <Text style={styles.emptyTitle}>Chưa có “{query.trim()}” trong kho</Text>
                <Text style={styles.emptyDesc}>
                  {canCreateProduct
                    ? 'Tạo sản phẩm mới để nhập hàng: điền tên, ảnh, mã vạch và nhà cung cấp.'
                    : 'Bạn có thể nhập các sản phẩm đã có trong danh mục.'}
                </Text>
                {canCreateProduct && (
                  <TouchableOpacity
                    style={styles.createBtn}
                    activeOpacity={0.85}
                    onPress={() => onCreateNew(query.trim())}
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
                    // Giá nhập của lần trước: hiện cho mọi tài khoản, mỗi lần nhập có thể khác.
                    const importPrice = getLastImportPrice(item);
                    return (
                      <TouchableOpacity
                        key={item.id}
                        style={styles.row}
                        activeOpacity={0.75}
                        onPress={() => onPick(item)}
                      >
                        <ItemThumb sku={item.sku} />
                        <View style={styles.rowInfo}>
                          <Text style={styles.rowName} numberOfLines={1}>
                            {item.name}
                          </Text>
                          <Text style={styles.rowMeta} numberOfLines={1}>
                            Tồn kho: {item.currentStock} ·{' '}
                            {importPrice === undefined
                              ? 'Chưa có giá nhập'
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
                  Mã đã có sẽ tự thêm vào phiếu. Mã chưa có sẽ mở form tạo sản phẩm mới và
                  điền sẵn mã vạch.
                </Text>
              </View>
            </View>
          </ScrollView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
};

const ItemThumb: React.FC<{ sku: string }> = ({ sku }) => {
  const source = useProductImage(sku);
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
