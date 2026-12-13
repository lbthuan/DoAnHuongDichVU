import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { Colors } from '../../constants/Colors';
import { notificationService } from '../../services/api/notificationService';

/**
 * Icon thông báo dùng chung cho các trang chính: mở màn thông báo và hiện số chưa đọc.
 * Số chưa đọc tải lại mỗi lần mở trang và mỗi phút.
 */
export const NotificationBell: React.FC = () => {
  const [unreadCount, setUnreadCount] = useState(0);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      const refresh = async () => {
        try {
          const result = await notificationService.list();
          if (active) setUnreadCount(result.unreadCount);
        } catch {
          // Giữ số đang hiển thị nếu backend tạm thời không truy cập được.
        }
      };
      void refresh();
      const interval = setInterval(() => void refresh(), 60_000);
      return () => {
        active = false;
        clearInterval(interval);
      };
    }, [])
  );

  return (
    <TouchableOpacity
      style={styles.button}
      activeOpacity={0.8}
      onPress={() => router.push('/notifications')}
      accessibilityRole="button"
      accessibilityLabel="Mở thông báo"
    >
      <Ionicons name="notifications-outline" size={22} color={Colors.textPrimary} />
      {unreadCount > 0 && (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
        </View>
      )}
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  button: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: Colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  badge: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#DC2626',
    borderWidth: 1.5,
    borderColor: Colors.surface,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
    lineHeight: 12,
  },
});
