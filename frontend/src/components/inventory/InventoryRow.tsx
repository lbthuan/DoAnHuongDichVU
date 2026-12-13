import React from 'react';
import { View, Text, StyleSheet, Image, TouchableOpacity } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../constants/Colors';
import { useProductImage } from '../../hooks/useProductImage';
import { InventoryItem } from '../../types';
import { useApp } from '../../context/AppContext';
import { formatCurrency } from '../../utils/format';
import { getStockLevel, getStockRatio, STOCK_LEVEL_COLOR, STOCK_LEVEL_LABEL } from '../../utils/inventory';

interface InventoryRowProps {
  item: InventoryItem;
  onPress?: (item: InventoryItem) => void;
  onDragStart?: (item: InventoryItem) => void;
  onDragMove?: (absoluteY: number) => void;
  onDragEnd?: (item: InventoryItem, absoluteY: number) => void;
}

export const InventoryRow: React.FC<InventoryRowProps> = ({ item, onPress, onDragStart, onDragMove, onDragEnd }) => {
  const { can } = useApp();
  // Giá chỉ hiển thị cho Admin hoặc Quản lý được Admin cấp quyền.
  const canViewPrice = can('pricing');
  const level = getStockLevel(item);
  const ratio = getStockRatio(item);
  const color = STOCK_LEVEL_COLOR[level];
  const image = useProductImage(item.sku);

  const barColor =
    level === 'OUT' ? '#DC2626' : level === 'LOW' ? '#D97706' : Colors.primary;
  const dragGesture = Gesture.Pan()
    .activateAfterLongPress(450)
    .onStart(() => onDragStart?.(item))
    .onUpdate((event) => onDragMove?.(event.absoluteY))
    .onEnd((event) => onDragEnd?.(item, event.absoluteY))
    .runOnJS(true);

  return (
    <GestureDetector gesture={dragGesture}>
    <TouchableOpacity
      style={styles.card}
      activeOpacity={0.82}
      onPress={() => onPress?.(item)}
      accessibilityRole="button"
      accessibilityLabel={`Xem thông tin sản phẩm ${item.name}`}
    >
      <View style={styles.topRow}>
        <View style={styles.thumb}>
          {image ? (
            <Image source={image} style={styles.thumbImage} resizeMode="cover" />
          ) : (
            <Ionicons name="cube-outline" size={22} color={Colors.textMuted} />
          )}
        </View>

        <View style={styles.infoCol}>
          <Text style={styles.name} numberOfLines={1}>
            {item.name}
          </Text>
          <Text style={styles.sku}>
            {item.sku} · {canViewPrice ? formatCurrency(item.price ?? 0) : 'Giá: ẩn'}
          </Text>
        </View>
        <View style={[styles.badge, { backgroundColor: color.bg }]}>
          <Text style={[styles.badgeText, { color: color.text }]}>
            {STOCK_LEVEL_LABEL[level]}
          </Text>
        </View>
      </View>

      <View style={styles.progressTrack}>
        <View
          style={[
            styles.progressFill,
            { width: `${Math.round(ratio * 100)}%`, backgroundColor: barColor },
          ]}
        />
      </View>

      <View style={styles.footerRow}>
        <Text style={styles.stockText}>
          Tồn: <Text style={styles.stockValue}>{item.currentStock}</Text> {item.unit}
        </Text>
        <Text style={styles.thresholdText}>Ngưỡng tối thiểu: {item.minThreshold}</Text>
      </View>
    </TouchableOpacity>
    </GestureDetector>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 14,
    marginHorizontal: 20,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  thumb: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#F1F4F1',
    borderWidth: 1,
    borderColor: Colors.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginRight: 12,
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  infoCol: {
    flex: 1,
    paddingRight: 10,
  },
  name: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  sku: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: Colors.borderLight,
    marginTop: 12,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  stockText: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  stockValue: {
    fontSize: 13,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  thresholdText: {
    fontSize: 11,
    color: Colors.textMuted,
  },
});
