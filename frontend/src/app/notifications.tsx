import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../constants/Colors';
import { EmptyState } from '../components/common/EmptyState';
import { notificationService } from '../services/api/notificationService';
import type { AppNotification } from '../services/api/notificationService';
import { formatDateTime } from '../utils/format';

export default function NotificationsScreen() {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const result = await notificationService.list();
      setItems(result.items);
      setUnreadCount(result.unreadCount);
    } catch {
      Alert.alert('Không tải được thông báo', 'Vui lòng kiểm tra kết nối và thử lại.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void load();
    const interval = setInterval(() => void load(true), 60_000);
    return () => clearInterval(interval);
  }, [load]));

  const exitSelection = () => {
    setSelecting(false);
    setSelectedIds([]);
  };

  const startSelection = () => {
    setSelecting(true);
    setSelectedIds([]);
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((current) => (
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]
    ));
  };

  const allSelected = items.length > 0 && selectedIds.length === items.length;

  const toggleSelectAll = () => {
    setSelectedIds(allSelected ? [] : items.map((item) => item.id));
  };

  const markAllRead = async () => {
    try {
      await notificationService.markAllRead();
      setItems((current) => current.map((item) => ({ ...item, isRead: true })));
      setUnreadCount(0);
    } catch {
      Alert.alert('Chưa cập nhật được', 'Không thể đánh dấu thông báo đã đọc. Vui lòng thử lại.');
    }
  };

  const runDelete = async (ids: string[]) => {
    if (deleting) return;
    setDeleting(true);
    try {
      const removed = await notificationService.deleteMany(ids);
      const removedIds = new Set(ids);
      setUnreadCount((count) =>
        Math.max(0, count - items.filter((item) => removedIds.has(item.id) && !item.isRead).length)
      );
      setItems((current) => current.filter((item) => !removedIds.has(item.id)));
      exitSelection();
      Alert.alert('Xoá thông báo', removed > 0 ? `Đã xoá ${removed} thông báo.` : 'Không có thông báo nào để xoá.');
    } catch {
      Alert.alert('Chưa xoá được', 'Vui lòng kiểm tra kết nối và thử lại.');
    } finally {
      setDeleting(false);
    }
  };

  const confirmDeleteSelected = () => {
    if (selectedIds.length === 0 || deleting) return;
    Alert.alert(
      'Xoá thông báo',
      `Xoá ${selectedIds.length} thông báo đã chọn?`,
      [
        { text: 'Huỷ', style: 'cancel' },
        { text: 'Xoá', style: 'destructive', onPress: () => void runDelete(selectedIds) },
      ]
    );
  };

  const openNotification = async (item: AppNotification) => {
    if (selecting) {
      toggleSelected(item.id);
      return;
    }
    try {
      if (!item.isRead) {
        await notificationService.markRead(item.id);
        setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, isRead: true } : entry));
        setUnreadCount((count) => Math.max(0, count - 1));
      }
      if (item.targetPath?.startsWith('/') && !item.targetPath.startsWith('//')) {
        router.push(item.targetPath as any);
      }
    } catch {
      Alert.alert('Chưa cập nhật được', 'Không thể mở thông báo. Vui lòng thử lại.');
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => (selecting ? exitSelection() : router.back())}
          accessibilityRole="button"
          accessibilityLabel={selecting ? 'Huỷ chọn' : 'Quay lại'}
        >
          <Ionicons name={selecting ? 'close' : 'chevron-back'} size={23} color={Colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.title}>{selecting ? 'Chọn thông báo' : 'Thông báo'}</Text>
          <Text style={styles.subtitle}>
            {selecting ? `${selectedIds.length} đã chọn` : unreadCount ? `${unreadCount} chưa đọc` : 'Tất cả đã đọc'}
          </Text>
        </View>
        {selecting ? (
          <TouchableOpacity style={styles.readAllButton} onPress={toggleSelectAll} accessibilityRole="button">
            <Text style={styles.readAllText}>{allSelected ? 'Bỏ chọn' : 'Chọn tất cả'}</Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.headerActions}>
            <TouchableOpacity
              style={styles.readAllButton}
              onPress={markAllRead}
              disabled={unreadCount === 0}
              accessibilityRole="button"
            >
              <Text style={[styles.readAllText, unreadCount === 0 && styles.disabledText]}>Đọc hết</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.deleteButton}
              onPress={startSelection}
              disabled={items.length === 0}
              accessibilityRole="button"
              accessibilityLabel="Chọn thông báo để xoá"
            >
              <Ionicons
                name="trash-outline"
                size={20}
                color={items.length === 0 ? Colors.textMuted : Colors.primary}
              />
            </TouchableOpacity>
          </View>
        )}
      </View>

      {loading ? (
        <View style={styles.center}><ActivityIndicator color={Colors.primary} /></View>
      ) : items.length === 0 ? (
        <ScrollView
          contentContainerStyle={styles.emptyContent}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(true); }} tintColor={Colors.primary} />}
        >
          <EmptyState icon="notifications-outline" title="Chưa có thông báo" description="Thông báo mới sẽ xuất hiện tại đây." />
        </ScrollView>
      ) : (
        <ScrollView
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(true); }} tintColor={Colors.primary} />}
        >
          {items.map((item) => {
            const selected = selectedIds.includes(item.id);
            return (
              <TouchableOpacity
                key={item.id}
                style={[styles.item, !item.isRead && styles.unreadItem, selected && styles.selectedItem]}
                activeOpacity={0.7}
                onPress={() => void openNotification(item)}
                onLongPress={() => { if (!selecting) { startSelection(); toggleSelected(item.id); } }}
                accessibilityRole="button"
              >
                <View style={[styles.iconWrap, !item.isRead && styles.unreadIconWrap]}>
                  <Ionicons
                    name={item.type === 'INVENTORY' ? 'cube-outline' : item.type === 'ORDER' ? 'receipt-outline' : item.type === 'STOCK_TRANSFER' ? 'swap-horizontal-outline' : item.type === 'EXPIRY' ? 'alert-circle-outline' : item.type === 'PRICE_UPDATE' ? 'pricetag-outline' : item.type === 'STOCK_IMPORT' ? 'download-outline' : item.type === 'STAFF_PERMISSION' ? 'shield-checkmark-outline' : 'notifications-outline'}
                    size={20}
                    color={!item.isRead ? '#DC2626' : Colors.primary}
                  />
                </View>
                <View style={styles.itemBody}>
                  <View style={styles.itemTitleRow}>
                    <Text style={[styles.itemTitle, !item.isRead && styles.unreadTitle]} numberOfLines={1}>{item.title}</Text>
                    {!item.isRead && <View style={styles.unreadDot} />}
                  </View>
                  <Text style={styles.message}>{item.message}</Text>
                  <Text style={styles.time}>{formatDateTime(item.createdAt)}</Text>
                </View>
                {selecting && (
                  <View style={styles.checkboxWrap}>
                    <Ionicons
                      name={selected ? 'checkbox' : 'square-outline'}
                      size={22}
                      color={selected ? Colors.primary : Colors.textMuted}
                    />
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}

      {selecting && (
        <View style={styles.selectionBar}>
          <Text style={styles.selectionHint}>
            {selectedIds.length > 0 ? `${selectedIds.length} thông báo sẽ bị xoá` : 'Chạm để chọn thông báo'}
          </Text>
          <TouchableOpacity
            style={[styles.deleteSelectedButton, selectedIds.length === 0 && styles.disabledButton]}
            onPress={confirmDeleteSelected}
            disabled={selectedIds.length === 0 || deleting}
            accessibilityRole="button"
          >
            <Text style={styles.deleteSelectedText}>{deleting ? 'Đang xoá…' : 'Xoá'}</Text>
          </TouchableOpacity>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: Colors.borderLight, backgroundColor: Colors.surface },
  backButton: { width: 40, height: 44, justifyContent: 'center' },
  headerTitleWrap: { flex: 1 },
  title: { fontSize: 19, fontWeight: '800', color: Colors.textPrimary },
  subtitle: { marginTop: 2, fontSize: 12, color: Colors.textSecondary },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  readAllButton: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 8 },
  readAllText: { fontSize: 13, fontWeight: '700', color: Colors.primary },
  deleteButton: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  disabledText: { color: Colors.textMuted },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyContent: { flexGrow: 1, justifyContent: 'center' },
  list: { paddingHorizontal: 16, paddingVertical: 12 },
  item: { flexDirection: 'row', gap: 12, padding: 14, marginBottom: 10, borderRadius: 14, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.borderLight },
  unreadItem: { borderColor: '#FECACA', backgroundColor: '#FEF2F2' },
  selectedItem: { borderColor: Colors.primary, backgroundColor: Colors.primaryLight },
  iconWrap: { width: 40, height: 40, borderRadius: 12, backgroundColor: Colors.borderLight, alignItems: 'center', justifyContent: 'center' },
  unreadIconWrap: { backgroundColor: '#FEE2E2' },
  itemBody: { flex: 1 },
  itemTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  itemTitle: { flex: 1, fontSize: 14, fontWeight: '700', color: Colors.textPrimary },
  unreadTitle: { color: '#B91C1C' },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#DC2626' },
  checkboxWrap: { width: 24, alignItems: 'center', justifyContent: 'center' },
  message: { marginTop: 5, fontSize: 13, lineHeight: 19, color: Colors.textSecondary },
  time: { marginTop: 7, fontSize: 11, color: Colors.textMuted },
  selectionBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: 1, borderTopColor: Colors.borderLight, backgroundColor: Colors.surface },
  selectionHint: { flex: 1, fontSize: 13, color: Colors.textSecondary },
  deleteSelectedButton: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 22, borderRadius: 10, backgroundColor: Colors.primary },
  deleteSelectedText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  disabledButton: { opacity: 0.4 },
});
