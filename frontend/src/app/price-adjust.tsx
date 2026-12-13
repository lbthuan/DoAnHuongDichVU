import React, { useMemo, useState } from 'react';
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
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
import { router } from 'expo-router';
import { Colors } from '../constants/Colors';
import { useProductImage } from '../hooks/useProductImage';
import { useApp } from '../context/AppContext';
import { InventoryItem } from '../types';
import { formatCurrency } from '../utils/format';
import { EmptyState } from '../components/common/EmptyState';
import { InlineBranchPicker } from '../components/common/InlineBranchPicker';
import { PagerFooter } from '../components/common/PagerFooter';

const onlyDigits = (value: string): string => value.replace(/[^0-9]/g, '').slice(0, 12);

const displayDigits = (digits: string): string =>
  digits ? Number(digits).toLocaleString('vi-VN') : '';

const signedCurrency = (value: number): string =>
  `${value > 0 ? '+' : value < 0 ? '-' : ''}${formatCurrency(Math.abs(value))}`;

const signedPercent = (value: number): string =>
  `${value > 0 ? '+' : value < 0 ? '-' : ''}${Math.abs(value).toFixed(1).replace('.', ',')}%`;

const ProductPhoto: React.FC<{ sku: string; style: React.ComponentProps<typeof Image>['style'] }> = ({
  sku,
  style,
}) => <Image source={useProductImage(sku)} style={style} resizeMode="cover" />;

/** Số sản phẩm hiển thị trên mỗi trang */
const PAGE_SIZE = 8;

/** Danh mục có thể thiếu khi dữ liệu cũ còn trong state (hot reload) — luôn có giá trị để không vỡ danh sách */
const categoryOf = (item: InventoryItem): string => item.category || 'Khác';

export default function PriceAdjustScreen() {
  const { currentBranch, switchBranch, inventory, updateProductPrice, can } = useApp();
  const canAdjustPrice = can('pricing');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('ALL');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<InventoryItem | null>(null);
  const [priceDigits, setPriceDigits] = useState('');
  const [saved, setSaved] = useState<{ name: string; price: number } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const branchItems = useMemo(
    () => inventory.filter((item) => item.branchId === currentBranch.id),
    [inventory, currentBranch.id]
  );

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    branchItems.forEach((item) => {
      const name = categoryOf(item);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    });
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'vi'))
      .map(([name, count]) => ({ name, count }));
  }, [branchItems]);

  const chipOptions = useMemo(
    () => [
      { key: 'ALL', label: 'Tất cả', count: branchItems.length },
      ...categories.map((item) => ({ key: item.name, label: item.name, count: item.count })),
    ],
    [branchItems.length, categories]
  );

  const filteredItems = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return branchItems.filter((item) => {
      if (category !== 'ALL' && categoryOf(item) !== category) return false;
      if (!keyword) return true;
      return item.name.toLowerCase().includes(keyword) || item.sku.toLowerCase().includes(keyword);
    });
  }, [branchItems, category, query]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filteredItems.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const newPrice = priceDigits ? Number(priceDigits) : 0;
  const oldPrice = editing?.price ?? 0;
  const delta = newPrice - oldPrice;
  const percent = oldPrice > 0 ? (delta / oldPrice) * 100 : 0;
  const canSave = !!editing && newPrice > 0 && newPrice !== oldPrice && !submitting;

  const selectCategory = (key: string) => {
    setCategory(key);
    setPage(1);
  };

  const changeQuery = (text: string) => {
    setQuery(text);
    setPage(1);
  };

  const openEditor = (item: InventoryItem) => {
    setEditing(item);
    setPriceDigits(String(item.price));
  };

  const closeEditor = () => {
    setEditing(null);
    setPriceDigits('');
  };

  const savePrice = async () => {
    if (!editing || !canSave) return;
    setSubmitting(true);
    try {
      await updateProductPrice(editing.sku, newPrice);
      setSaved({ name: editing.name, price: newPrice });
      closeEditor();
    } catch {
      // Lỗi đã được ToastContext hiển thị
    } finally {
      setSubmitting(false);
    }
  };

  /** Bắt buộc xác nhận vì giá mới áp dụng cho toàn bộ chi nhánh. */
  const handleSave = () => {
    if (!editing || !canSave) return;
    Alert.alert(
      'Đồng bộ giá bán?',
      `${editing.name} (${editing.sku})\n${formatCurrency(oldPrice)} → ${formatCurrency(newPrice)}\nÁp dụng cho toàn bộ chi nhánh.`,
      [
        { text: 'Kiểm tra lại', style: 'cancel' },
        { text: 'Đồng bộ', onPress: () => void savePrice() },
      ]
    );
  };

  if (!canAdjustPrice) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <TouchableOpacity style={styles.backBtn} activeOpacity={0.7} onPress={() => router.back()}>
            <Ionicons name="chevron-back" size={22} color={Colors.textPrimary} />
          </TouchableOpacity>
          <View style={styles.headerText}>
            <Text style={styles.headerTitle}>Chỉnh giá</Text>
          </View>
        </View>
        <EmptyState
          icon="lock-closed-outline"
          title="Không có quyền chỉnh giá"
          description="Quản lý chỉ được chỉnh giá khi Admin đã cấp quyền. Nhân viên không được xem hoặc chỉnh giá."
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} activeOpacity={0.7} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={22} color={Colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.headerText}>
          <Text style={styles.headerTitle}>Chỉnh giá</Text>
          <Text style={styles.headerSubtitle}>Chọn sản phẩm cần đổi giá</Text>
        </View>
      </View>

      <View style={styles.branchPickerRow}>
        <InlineBranchPicker
          value={currentBranch.id}
          onSelect={(branchId) => {
            switchBranch(branchId);
            setPage(1);
          }}
        />
      </View>

      <View style={styles.searchBox}>
        <Ionicons name="search-outline" size={18} color={Colors.textMuted} />
        <TextInput
          style={styles.searchInput}
          placeholder="Tìm theo tên sản phẩm hoặc SKU"
          placeholderTextColor={Colors.textMuted}
          value={query}
          onChangeText={changeQuery}
          autoCorrect={false}
        />
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.chipBar}
        contentContainerStyle={styles.chipBarContent}
        keyboardShouldPersistTaps="handled"
      >
        {chipOptions.map((option) => {
          const isActive = option.key === category;
          return (
            <TouchableOpacity
              key={option.key}
              style={[styles.chip, isActive && styles.chipActive]}
              activeOpacity={0.8}
              onPress={() => selectCategory(option.key)}
            >
              <Text style={[styles.chipText, isActive && styles.chipTextActive]}>
                {option.label} · {option.count}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}
      >
        {saved && (
          <View style={styles.successCard}>
            <Ionicons name="checkmark-circle" size={20} color={Colors.primary} />
            <View style={styles.flex}>
              <Text style={styles.successTitle}>Đã đồng bộ giá bán</Text>
              <Text style={styles.successText} numberOfLines={2}>
                {saved.name} · {formatCurrency(saved.price)} · Toàn bộ chi nhánh
              </Text>
            </View>
            <TouchableOpacity activeOpacity={0.7} onPress={() => setSaved(null)}>
              <Ionicons name="close" size={18} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>
        )}

        <View style={styles.listHeader}>
          <Text style={styles.listTitle}>Danh sách sản phẩm</Text>
        </View>

        {filteredItems.length === 0 ? (
          <EmptyState
            icon="pricetag-outline"
            title="Không tìm thấy sản phẩm"
            description="Thử từ khoá khác hoặc chuyển sang chi nhánh khác."
          />
        ) : (
          pageItems.map((item) => (
            <TouchableOpacity
              key={item.id}
              style={styles.itemCard}
              activeOpacity={0.85}
              onPress={() => openEditor(item)}
            >
              <ProductPhoto sku={item.sku} style={styles.itemThumb} />
              <View style={styles.itemInfo}>
                <Text style={styles.itemName} numberOfLines={2}>
                  {item.name}
                </Text>
                <Text style={styles.itemMeta}>
                  {item.sku} · {categoryOf(item)} · Tồn {item.currentStock} {item.unit}
                </Text>
                <Text style={styles.itemPrice}>
                  Giá bán:{' '}
                  <Text style={styles.itemPriceValue}>
                    {formatCurrency(item.price ?? 0)}
                  </Text>
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={Colors.textMuted} />
            </TouchableOpacity>
          ))
        )}

        <View style={styles.bottomSpacer} />
      </ScrollView>

      <PagerFooter
        currentPage={currentPage}
        totalPages={totalPages}
        totalItems={filteredItems.length}
        pageSize={PAGE_SIZE}
        onPageChange={setPage}
      />

      <Modal visible={!!editing} animationType="slide" onRequestClose={closeEditor}>
        {/* Modal là một cửa sổ native riêng nên cần SafeAreaProvider riêng để tránh tai thỏ / Dynamic Island */}
        <SafeAreaProvider initialMetrics={initialWindowMetrics}>
          <SafeAreaView style={styles.editorSafeArea} edges={['top', 'bottom']}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.flex}
          >
            {editing && (
              <>
                <View style={styles.editorHeader}>
                  <TouchableOpacity
                    style={styles.backBtn}
                    activeOpacity={0.7}
                    onPress={closeEditor}
                  >
                    <Ionicons name="chevron-back" size={22} color={Colors.textPrimary} />
                  </TouchableOpacity>
                  <View style={styles.headerText}>
                    <Text style={styles.editorTitle}>Điều chỉnh giá</Text>
                    <Text style={styles.headerSubtitle}>Thay đổi một lần, áp dụng mọi nơi</Text>
                  </View>
                </View>

                <ScrollView
                  style={styles.container}
                  contentContainerStyle={styles.editorContent}
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  <View style={styles.productCard}>
                    <ProductPhoto sku={editing.sku} style={styles.productThumb} />
                    <View style={styles.flex}>
                      <Text style={styles.productMeta}>
                        {categoryOf(editing).toUpperCase()} / {editing.sku}
                      </Text>
                      <Text style={styles.productName} numberOfLines={2}>
                        {editing.name}
                      </Text>
                      <Text style={styles.productUnit}>Đơn vị: {editing.unit}</Text>
                    </View>
                  </View>

                  <Text style={styles.fieldLabel}>Giá bán mới</Text>
                  <View style={styles.priceInputBox}>
                    <TextInput
                      style={styles.priceInput}
                      value={displayDigits(priceDigits)}
                      onChangeText={(text) => setPriceDigits(onlyDigits(text))}
                      keyboardType="number-pad"
                      placeholder="0"
                      placeholderTextColor={Colors.textMuted}
                      maxLength={16}
                      selectTextOnFocus
                    />
                    <Text style={styles.priceUnit}>VNĐ</Text>
                  </View>

                  <View style={styles.compareRow}>
                    <Text style={styles.compareLabel}>
                      Giá hiện tại:{' '}
                      <Text style={styles.compareValue}>{formatCurrency(oldPrice)}</Text>
                    </Text>
                    <Text
                      style={[
                        styles.deltaText,
                        {
                          color:
                            delta > 0
                              ? Colors.primary
                              : delta < 0
                                ? '#DC2626'
                                : Colors.textSecondary,
                        },
                      ]}
                    >
                      {delta === 0
                        ? 'Không thay đổi'
                        : `${signedCurrency(delta)} (${signedPercent(percent)})`}
                    </Text>
                  </View>

                  <Text style={styles.sectionTitle}>Phạm vi áp dụng</Text>
                  <View style={styles.scopeCard}>
                    <View style={styles.scopeHeader}>
                      <Ionicons name="checkmark-circle" size={18} color={Colors.primary} />
                      <Text style={styles.scopeTitle}>Toàn bộ chi nhánh</Text>
                    </View>
                    <Text style={styles.scopeText}>
                      Đồng bộ giá trên quầy bán hàng và các thiết bị trong hệ thống sau khi xác
                      nhận.
                    </Text>
                    <View style={styles.scopeBadge}>
                      <Text style={styles.scopeBadgeText}>
                        Một mức giá chung · Không áp dụng riêng lẻ
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.sectionTitle}>Xem lại thay đổi</Text>
                  <View style={styles.reviewCard}>
                    <View style={styles.reviewRow}>
                      <Text style={styles.reviewLabel}>Giá cũ</Text>
                      <Text style={styles.reviewValue}>{formatCurrency(oldPrice)}</Text>
                    </View>
                    <View style={styles.reviewDivider} />
                    <View style={styles.reviewRow}>
                      <Text style={styles.reviewLabel}>Giá mới</Text>
                      <Text style={styles.reviewValueStrong}>{formatCurrency(newPrice)}</Text>
                    </View>
                  </View>

                  <Text style={styles.sectionTitle}>Lưu ý</Text>
                  <Text style={styles.noteText}>
                    Giá mới áp dụng cho các đơn hàng tạo sau khi lưu.
                  </Text>
                  <Text style={styles.noteText}>Các đơn đã hoàn tất không bị thay đổi.</Text>
                  <View style={styles.noteDivider} />
                  <Text style={styles.noteItalic}>
                    Kiểm tra giá trước khi đồng bộ toàn hệ thống.
                  </Text>
                </ScrollView>

                <View style={styles.editorFooter}>
                  <TouchableOpacity
                    style={styles.cancelLink}
                    activeOpacity={0.7}
                    onPress={closeEditor}
                  >
                    <Text style={styles.cancelLinkText}>Hủy</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.saveBtn, !canSave && styles.saveBtnDisabled]}
                    activeOpacity={0.85}
                    disabled={!canSave}
                    onPress={handleSave}
                  >
                    <Text style={styles.saveBtnText}>Lưu &amp; đồng bộ giá</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </KeyboardAvoidingView>
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  flex: {
    flex: 1,
  },
  container: {
    flex: 1,
  },
  contentContainer: {
    paddingTop: 4,
    paddingBottom: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 14,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: Colors.textPrimary,
    letterSpacing: -0.4,
  },
  headerSubtitle: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  branchPickerRow: {
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.surface,
    marginHorizontal: 20,
    marginBottom: 14,
    paddingHorizontal: 14,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: Colors.textPrimary,
    paddingVertical: 0,
  },
  chipBar: {
    flexGrow: 0,
    marginBottom: 12,
  },
  chipBarContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
  },
  chip: {
    minHeight: 34,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  chipActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  chipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginHorizontal: 20,
    marginBottom: 10,
  },
  listTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  successCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: Colors.primaryLight,
    borderWidth: 1,
    borderColor: Colors.primaryBorder,
    borderRadius: 14,
    marginHorizontal: 20,
    marginBottom: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  successTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: Colors.statusSuccess,
  },
  successText: {
    fontSize: 12,
    color: Colors.statusSuccess,
    marginTop: 2,
  },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    marginHorizontal: 20,
    marginBottom: 10,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  itemThumb: {
    width: 56,
    height: 56,
    borderRadius: 12,
    backgroundColor: '#F1F3F0',
  },
  itemInfo: {
    flex: 1,
  },
  itemName: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  itemMeta: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 3,
  },
  itemPrice: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 6,
  },
  itemPriceValue: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  bottomSpacer: {
    height: 12,
  },
  editorSafeArea: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  editorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 12,
  },
  editorTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: Colors.textPrimary,
    letterSpacing: -0.4,
  },
  editorContent: {
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 24,
  },
  productCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    padding: 12,
    marginBottom: 18,
  },
  productThumb: {
    width: 64,
    height: 64,
    borderRadius: 12,
    backgroundColor: '#F1F3F0',
  },
  productMeta: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.textMuted,
    letterSpacing: 0.6,
  },
  productName: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.textPrimary,
    letterSpacing: -0.3,
    marginTop: 3,
  },
  productUnit: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 4,
  },
  fieldLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginBottom: 8,
  },
  priceInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: Colors.primary,
    borderRadius: 16,
    paddingHorizontal: 16,
    height: 66,
    backgroundColor: Colors.surface,
  },
  priceInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 30,
    fontWeight: '800',
    color: Colors.textPrimary,
    paddingVertical: 0,
    letterSpacing: -0.5,
  },
  priceUnit: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textMuted,
    marginLeft: 8,
  },
  compareRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 10,
    marginBottom: 22,
  },
  compareLabel: {
    fontSize: 12,
    color: Colors.textMuted,
  },
  compareValue: {
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  deltaText: {
    fontSize: 12,
    fontWeight: '700',
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginBottom: 10,
  },
  scopeCard: {
    backgroundColor: '#EDF6F0',
    borderWidth: 1,
    borderColor: '#CDE8D7',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 8,
    marginBottom: 22,
  },
  scopeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  scopeTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.statusSuccess,
  },
  scopeText: {
    fontSize: 12,
    color: Colors.statusSuccess,
    lineHeight: 18,
  },
  scopeBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#DCEFE3',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginTop: 2,
  },
  scopeBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.statusSuccess,
  },
  reviewCard: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 2,
    marginBottom: 22,
  },
  reviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  reviewDivider: {
    height: 1,
    backgroundColor: Colors.borderLight,
  },
  reviewLabel: {
    fontSize: 13,
    color: Colors.textSecondary,
  },
  reviewValue: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  reviewValueStrong: {
    fontSize: 17,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  noteText: {
    fontSize: 12,
    color: Colors.textSecondary,
    lineHeight: 18,
  },
  noteDivider: {
    height: 1,
    backgroundColor: Colors.borderLight,
    marginVertical: 12,
  },
  noteItalic: {
    fontSize: 12,
    fontStyle: 'italic',
    color: Colors.textMuted,
    lineHeight: 18,
  },
  editorFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 12,
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
    backgroundColor: Colors.surface,
  },
  cancelLink: {
    flex: 1,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelLinkText: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  saveBtn: {
    flex: 3,
    height: 50,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.primary,
  },
  saveBtnDisabled: {
    opacity: 0.45,
  },
  saveBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
