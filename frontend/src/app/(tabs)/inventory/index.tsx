import React, { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../../constants/Colors';
import { useApp } from '../../../context/AppContext';
import { getStockLevel, StockLevel } from '../../../utils/inventory';
import { ScreenHeader } from '../../../components/common/ScreenHeader';
import { NotificationBell } from '../../../components/common/NotificationBell';
import { SegmentedTabs } from '../../../components/common/SegmentedTabs';
import { EmptyState } from '../../../components/common/EmptyState';
import { InlineBranchPicker } from '../../../components/common/InlineBranchPicker';
import { PagerFooter } from '../../../components/common/PagerFooter';
import { InventorySummaryCard } from '../../../components/inventory/InventorySummaryCard';
import { InventoryRow } from '../../../components/inventory/InventoryRow';
import { StockTransferCard } from '../../../components/inventory/StockTransferCard';
import { ShortageReportModal } from '../../../components/inventory/ShortageReportModal';
import { ProductDetailsModal } from '../../../components/inventory/ProductDetailsModal';
import { StockTransferNote } from '../../../types';
import { inventoryService } from '../../../services/api/inventoryService';
import { USE_MOCK } from '../../../services/api/config';

type InventoryTab = 'STOCK' | 'TRANSFERS';
type StockFilter = 'ALL' | StockLevel;

const TAB_OPTIONS: { key: InventoryTab; label: string }[] = [
  { key: 'STOCK', label: 'Tồn kho' },
  { key: 'TRANSFERS', label: 'Phiếu kho' },
];

const FILTER_OPTIONS: { key: StockFilter; label: string }[] = [
  { key: 'ALL', label: 'Tất cả' },
  { key: 'OUT', label: 'Hết hàng' },
  { key: 'LOW', label: 'Sắp hết' },
  { key: 'OK', label: 'Còn hàng' },
];

/** Số sản phẩm hiển thị trên mỗi trang của danh sách tồn kho */
const PAGE_SIZE = 8;

export default function InventoryScreen() {
  const { tab: requestedTab } = useLocalSearchParams<{ tab?: string }>();
  const { currentBranch, allBranches, switchBranch, transfers, updateTransferStatus, inventory, refreshAll, can } =
    useApp();
  const canViewPrice = can('pricing');
  const branchNameOf = useCallback((branchId?: string) =>
    allBranches.find((branch) => branch.id === branchId)?.name ?? 'Không xác định', [allBranches]);
  const [tabSelection, setTabSelection] = useState<{
    requestedTab?: string;
    tab: InventoryTab;
  } | null>(null);
  const tab =
    tabSelection && tabSelection.requestedTab === requestedTab
      ? tabSelection.tab
      : requestedTab === 'transfers'
        ? 'TRANSFERS'
        : 'STOCK';
  const selectTab = (nextTab: InventoryTab) =>
    setTabSelection({ requestedTab, tab: nextTab });
  const [query, setQuery] = useState('');
  const [level, setLevel] = useState<StockFilter>('ALL');
  const [page, setPage] = useState(1);
  const [refreshing, setRefreshing] = useState(false);
  /** Phiếu đang mở form báo thiếu */
  const [shortageTarget, setShortageTarget] = useState<StockTransferNote | null>(null);
  const [productDetailsTarget, setProductDetailsTarget] = useState<(typeof inventory)[number] | null>(null);
  const [dragItem, setDragItem] = useState<(typeof inventory)[number] | null>(null);
  const [dropZone, setDropZone] = useState<{ top: number; bottom: number } | null>(null);
  /** Số nháp hủy hàng đang chờ làm tiếp */
  const [draftCount, setDraftCount] = useState(0);
  const [isOverDropZone, setIsOverDropZone] = useState(false);
  const dropZoneRef = React.useRef<React.ElementRef<typeof View>>(null);

  React.useEffect(() => {
    if (!dragItem) return;
    const frame = requestAnimationFrame(() => {
      dropZoneRef.current?.measureInWindow((_x, y, _width, height) =>
        setDropZone({ top: y, bottom: y + height })
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [dragItem]);

  const finishProductDrag = (item: (typeof inventory)[number], absoluteY: number) => {
    if (dropZone && absoluteY >= dropZone.top && absoluteY <= dropZone.bottom) {
      router.push({ pathname: '/cancel-expired-product', params: { sku: item.sku, branchId: item.branchId } });
    }
    setDragItem(null);
    setDropZone(null);
    setIsOverDropZone(false);
  };

  // Quay lại tab sau khi nhập/chuyển kho ở màn khác thì tải lại tồn kho thật.
  useFocusEffect(
    useCallback(() => {
      void refreshAll();
    }, [refreshAll])
  );

  // Cập nhật số nháp hủy hàng mỗi lần mở tab.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void inventoryService
        .getDisposalDrafts()
        .then((rows) => {
          if (active) setDraftCount(rows.length);
        })
        .catch(() => undefined);
      return () => {
        active = false;
      };
    }, [])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refreshAll();
    } finally {
      setRefreshing(false);
    }
  }, [refreshAll]);

  const branchItems = useMemo(
    () => inventory.filter((item) => item.branchId === currentBranch.id),
    [inventory, currentBranch.id]
  );

  const levelCounts = useMemo(() => {
    const counts: Record<StockLevel, number> = { OUT: 0, LOW: 0, OK: 0 };
    branchItems.forEach((item) => {
      counts[getStockLevel(item)] += 1;
    });
    return counts;
  }, [branchItems]);

  const filteredItems = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return branchItems.filter((item) => {
      if (level !== 'ALL' && getStockLevel(item) !== level) return false;
      if (!keyword) return true;
      return (
        item.name.toLowerCase().includes(keyword) || item.sku.toLowerCase().includes(keyword)
      );
    });
  }, [branchItems, level, query]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filteredItems.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const summary = useMemo(() => {
    const value = canViewPrice
      ? branchItems.reduce((sum, item) => sum + item.currentStock * (item.price ?? 0), 0)
      : 0;
    return { total: branchItems.length, low: levelCounts.LOW, out: levelCounts.OUT, value };
  }, [branchItems, canViewPrice, levelCounts]);

  const branchTransfers = useMemo(
    () =>
      transfers
        .filter(
          (note) => note.toBranchId === currentBranch.id || note.fromBranchId === currentBranch.id
        )
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [transfers, currentBranch.id]
  );

  const selectLevel = (key: StockFilter) => {
    setLevel(key);
    setPage(1);
  };

  const changeQuery = (value: string) => {
    setQuery(value);
    setPage(1);
  };

  /** Nhận hàng / huỷ phiếu; lỗi đã được ToastContext hiển thị */
  const runTransferAction = async (noteId: string, status: 'RECEIVED' | 'CANCELLED') => {
    try {
      await updateTransferStatus(noteId, status);
    } catch {
      // Bỏ qua, thông báo lỗi do context xử lý
    }
  };

  /** Bắt buộc xác nhận: nhận hàng làm tăng tồn kho, huỷ phiếu không thể hoàn tác. */
  const handleTransferAction = (noteId: string, status: 'RECEIVED' | 'CANCELLED') => {
    const isReceive = status === 'RECEIVED';
    Alert.alert(
      isReceive ? 'Xác nhận nhận hàng?' : 'Huỷ phiếu kho?',
      isReceive
        ? 'Tồn kho chi nhánh nhận sẽ tăng theo phiếu này và không thể hoàn tác.'
        : 'Phiếu sẽ bị huỷ và không thể nhận hàng sau đó.',
      [
        { text: 'Để sau', style: 'cancel' },
        {
          text: isReceive ? 'Nhận hàng' : 'Huỷ phiếu',
          style: isReceive ? 'default' : 'destructive',
          onPress: () => void runTransferAction(noteId, status),
        },
      ]
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScreenHeader
        title="Sản phẩm"
        subtitleNode={
          <InlineBranchPicker
            value={currentBranch.id}
            onSelect={(branchId) => {
              switchBranch(branchId);
              setPage(1);
            }}
          />
        }
        right={<NotificationBell />}
      />

      <SegmentedTabs options={TAB_OPTIONS} selected={tab} onSelect={selectTab} />

      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={Colors.primary}
            colors={[Colors.primary]}
          />
        }
      >
        {tab === 'STOCK' ? (
          <>
            <InventorySummaryCard
              totalItems={summary.total}
              lowStockCount={summary.low}
              outOfStockCount={summary.out}
              stockValue={summary.value}
              showStockValue={canViewPrice}
            />

            <View style={styles.disposalLinks}>
              <TouchableOpacity
                style={styles.disposalLink}
                activeOpacity={0.85}
                onPress={() => router.push('/disposal-history')}
              >
                <Ionicons name="trash-outline" size={15} color="#B8322A" />
                <Text style={styles.disposalLinkText}>Lịch sử hủy</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.disposalLink}
                activeOpacity={0.85}
                onPress={() => router.push('/disposal-drafts')}
              >
                <Ionicons name="bookmark-outline" size={15} color={Colors.primary} />
                <Text style={styles.disposalLinkText}>
                  Nháp hủy{draftCount > 0 ? ` (${draftCount})` : ''}
                </Text>
              </TouchableOpacity>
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
              {FILTER_OPTIONS.map((option) => {
                const isActive = option.key === level;
                return (
                  <TouchableOpacity
                    key={option.key}
                    style={[styles.chip, isActive && styles.chipActive]}
                    activeOpacity={0.8}
                    onPress={() => selectLevel(option.key)}
                  >
                    <Text style={[styles.chipText, isActive && styles.chipTextActive]}>
                      {option.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {filteredItems.length === 0 ? (
              <EmptyState
                icon="cube-outline"
                title="Không tìm thấy sản phẩm"
                description="Thử bộ lọc khác hoặc chuyển sang chi nhánh khác."
              />
            ) : (
              pageItems.map((item) => (
                <InventoryRow
                  key={item.id}
                  item={item}
                  onPress={setProductDetailsTarget}
                  onDragStart={(selected) => setDragItem(selected)}
                  onDragMove={(absoluteY) => setIsOverDropZone(!!dropZone && absoluteY >= dropZone.top && absoluteY <= dropZone.bottom)}
                  onDragEnd={finishProductDrag}
                />
              ))
            )}
          </>
        ) : branchTransfers.length === 0 ? (
          <EmptyState
            icon="swap-horizontal-outline"
            title="Chưa có phiếu kho"
            description="Các phiếu nhập và chuyển kho của chi nhánh sẽ hiển thị tại đây."
          />
        ) : (
          branchTransfers.map((note) => {
            const canRespond =
              can('inventory') && note.status === 'PENDING' && note.toBranchId === currentBranch.id;
            return (
              <StockTransferCard
                key={note.id}
                note={note}
                branchName={branchNameOf}
                onReceive={
                  canRespond ? () => handleTransferAction(note.id, 'RECEIVED') : undefined
                }
                onReportShortage={canRespond ? () => setShortageTarget(note) : undefined}
                onCancel={
                  canRespond ? () => handleTransferAction(note.id, 'CANCELLED') : undefined
                }
                onEdit={
                  can('import') && note.type === 'IMPORT' && note.status === 'RECEIVED'
                    ? () =>
                        router.push({
                          pathname: '/purchase-receipt',
                          params: { editId: note.id },
                        })
                    : undefined
                }
              />
            );
          })
        )}

        <View style={styles.bottomSpacer} />
      </ScrollView>

      <ShortageReportModal
        key={shortageTarget?.id ?? 'no-shortage'}
        note={shortageTarget}
        onClose={() => setShortageTarget(null)}
        onSubmit={async ({ shortageItems, shortageNote }) => {
          if (!shortageTarget) return;
          try {
            await updateTransferStatus(shortageTarget.id, 'SHORTAGE', {
              shortageItems,
              shortageNote,
            });
            setShortageTarget(null);
          } catch {
            // Lỗi đã được ToastContext hiển thị
          }
        }}
      />

      {productDetailsTarget && (
        <ProductDetailsModal
          item={productDetailsTarget}
          canEdit={can('products') && !USE_MOCK}
          readOnlyReason={
            USE_MOCK
              ? 'Chưa kết nối backend nên không thể lưu chỉnh sửa sản phẩm.'
              : 'Bạn chưa được cấp quyền chỉnh sửa sản phẩm.'
          }
          onClose={() => setProductDetailsTarget(null)}
          onSaved={refreshAll}
        />
      )}

      {tab === 'STOCK' && (
        <PagerFooter
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={filteredItems.length}
          pageSize={PAGE_SIZE}
          onPageChange={setPage}
        />
      )}
      {dragItem && tab === 'STOCK' && (
        <View
          ref={dropZoneRef}
          collapsable={false}
          style={[styles.expiredDropZone, isOverDropZone && styles.expiredDropZoneActive]}
          pointerEvents="none"
        >
          <Ionicons name="trash-outline" size={20} color="#FFFFFF" />
          <Text style={styles.expiredDropText}>Thả vào đây để hủy hàng hết hạn</Text>
        </View>
      )}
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
    paddingTop: 4,
    paddingBottom: 20,
  },
  disposalLinks: {
    flexDirection: 'row',
    gap: 8,
    marginHorizontal: 20,
    marginBottom: 12,
  },
  disposalLink: {
    flex: 1,
    height: 38,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  disposalLinkText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.surface,
    marginHorizontal: 20,
    marginBottom: 12,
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
    minHeight: 32,
    paddingHorizontal: 14,
    paddingVertical: 6,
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
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  chipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  bottomSpacer: {
    height: 12,
  },
  expiredDropZone: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 78,
    minHeight: 58,
    borderRadius: 14,
    backgroundColor: '#B8322A',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 9,
    elevation: 8,
  },
  expiredDropZoneActive: {
    backgroundColor: '#8F211B',
    transform: [{ scale: 1.03 }],
  },
  expiredDropText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
