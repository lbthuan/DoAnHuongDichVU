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
  const [deletingRead, setDeletingRead] = useState(false);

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
  }, [load]));

  const markAllRead = async () => {
    try {
      await notificationService.markAllRead();
      setItems((current) => current.map((item) => ({ ...item, isRead: true })));
      setUnreadCount(0);
    } catch {
      Alert.alert('Chưa cập nhật được', 'Không thể đánh dấu thông báo đã đọc. Vui lòng thử lại.');
    }
  };

  const deleteRead = async () => {
    if (deletingRead) return;
    setDeletingRead(true);
    try {
      // Số lượng lấy từ máy chủ vì danh sách đang hiện có thể chỉ là 50 mục mới nhất.
      const removed = await notificationService.deleteRead();
      setItems((current) => current.filter((item) => !item.isRead));
      Alert.alert(
        'Xoá thông báo đã đọc',
        removed > 0 ? `Đã xoá ${removed} thông báo đã đọc.` : 'Không có thông báo đã đọc để xoá.'
      );
    } catch {
      Alert.alert('Chưa xoá được', 'Vui lòng kiểm tra kết nối và thử lại.');
    } finally {
      setDeletingRead(false);
    }
  };

  const confirmDeleteRead = () => {
    if (deletingRead) return;
    Alert.alert(
      'Xoá thông báo đã đọc',
      'Tất cả thông báo đã đọc sẽ bị xoá. Thông báo chưa đọc được giữ lại.',
      [
        { text: 'Huỷ', style: 'cancel' },
        { text: 'Xoá', style: 'destructive', onPress: () => void deleteRead() },
      ]
    );
  };

  const openNotification = async (item: AppNotification) => {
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
        <TouchableOpacity style={styles.backButton} onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Quay lại">
          <Ionicons name="chevron-back" size={23} color={Colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.title}>Thông báo</Text>
          <Text style={styles.subtitle}>{unreadCount ? `${unreadCount} chưa đọc` : 'Tất cả đã đọc'}</Text>
        </View>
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
            onPress={confirmDeleteRead}
            disabled={deletingRead}
            accessibilityRole="button"
            accessibilityLabel="Xoá thông báo đã đọc"
          >
            <Ionicons
              name="trash-outline"
              size={20}
              color={deletingRead ? Colors.textMuted : Colors.primary}
            />
          </TouchableOpacity>
        </View>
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
          {items.map((item) => (
            <TouchableOpacity
              key={item.id}
              style={[styles.item, !item.isRead && styles.unreadItem]}
              activeOpacity={0.7}
              onPress={() => void openNotification(item)}
              accessibilityRole="button"
            >
              <View style={[styles.iconWrap, !item.isRead && styles.unreadIconWrap]}>
                <Ionicons
                  name={item.type === 'INVENTORY' ? 'cube-outline' : item.type === 'ORDER' ? 'receipt-outline' : item.type === 'STOCK_TRANSFER' ? 'swap-horizontal-outline' : item.type === 'EXPIRY' ? 'alert-circle-outline' : 'notifications-outline'}
                  size={20}
                  color={Colors.primary}
                />
              </View>
              <View style={styles.itemBody}>
                <View style={styles.itemTitleRow}>
                  <Text style={styles.itemTitle} numberOfLines={1}>{item.title}</Text>
                  {!item.isRead && <View style={styles.unreadDot} />}
                </View>
                <Text style={styles.message}>{item.message}</Text>
                <Text style={styles.time}>{formatDateTime(item.createdAt)}</Text>
              </View>
            </TouchableOpacity>
          ))}
        </ScrollView>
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
  unreadItem: { borderColor: Colors.primaryBorder, backgroundColor: '#FBFEFC' },
  iconWrap: { width: 40, height: 40, borderRadius: 12, backgroundColor: Colors.borderLight, alignItems: 'center', justifyContent: 'center' },
  unreadIconWrap: { backgroundColor: Colors.primaryLight },
  itemBody: { flex: 1 },
  itemTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  itemTitle: { flex: 1, fontSize: 14, fontWeight: '700', color: Colors.textPrimary },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: Colors.primary },
  message: { marginTop: 5, fontSize: 13, lineHeight: 19, color: Colors.textSecondary },
  time: { marginTop: 7, fontSize: 11, color: Colors.textMuted },
});
