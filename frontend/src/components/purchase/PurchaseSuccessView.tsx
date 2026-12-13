import React from 'react';
import {
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../constants/Colors';
import { useProductImage } from '../../hooks/useProductImage';
import { formatCurrency } from '../../utils/format';

export interface ReceiptStockRow {
  sku: string;
  name: string;
  unit: string;
  stockAfter: number;
  delta: number;
  isNew: boolean;
}

export interface ReceiptSummary {
  code: string;
  dateLabel: string;
  branchName: string;
  receiver: string;
  itemCount: number;
  totalQty: number;
  newCount: number;
  totalAmount: number;
  stocks: ReceiptStockRow[];
}

interface PurchaseSuccessViewProps {
  receipt: ReceiptSummary;
  onCreateAnother: () => void;
  onGoHome: () => void;
}

export const PurchaseSuccessView: React.FC<PurchaseSuccessViewProps> = ({
  receipt,
  onCreateAnother,
  onGoHome,
}) => {
  return (
    <View style={styles.container}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.iconCircle}>
          <Ionicons name="checkmark" size={34} color="#FFFFFF" />
        </View>

        <Text style={styles.title}>Đã nhập kho thành công</Text>
        <Text style={styles.subtitle} numberOfLines={2}>
          Phiếu {receipt.code} đã được lưu. Tồn kho của {receipt.branchName} đã được cập nhật.
        </Text>

        <View style={styles.card}>
          <SummaryRow label="Ngày nhập" value={receipt.dateLabel} />
          <SummaryRow label="Người nhận hàng" value={receipt.receiver} />
          <SummaryRow
            label="Số lượng"
            value={`${receipt.itemCount} mặt hàng · ${receipt.totalQty} đơn vị`}
          />
          {receipt.newCount > 0 && (
            <SummaryRow label="Sản phẩm mới tạo" value={`${receipt.newCount} sản phẩm`} />
          )}
          <View style={styles.divider} />
          <View style={styles.summaryRow}>
            <Text style={styles.summaryTotalLabel}>Tổng hóa đơn nhập</Text>
            <Text style={styles.summaryTotalValue}>
              {formatCurrency(receipt.totalAmount)}
            </Text>
          </View>
        </View>

        <Text style={styles.sectionTitle}>Tồn kho đã cập nhật</Text>
        <View style={styles.card}>
          {receipt.stocks.map((row) => (
            <View key={`${row.sku}-${row.name}`} style={styles.stockRow}>
              <StockThumb sku={row.sku} />
              <View style={styles.stockInfo}>
                <View style={styles.stockNameRow}>
                  <Text style={styles.stockName} numberOfLines={1}>
                    {row.name}
                  </Text>
                  {row.isNew && (
                    <View style={styles.newBadge}>
                      <Text style={styles.newBadgeText}>Mới</Text>
                    </View>
                  )}
                </View>
                <Text style={styles.stockMeta}>
                  Tồn kho hiện tại: {row.stockAfter} {row.unit}
                </Text>
              </View>
              <View style={styles.deltaPill}>
                <Text style={styles.deltaText}>+{row.delta}</Text>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <TouchableOpacity
          style={styles.primaryBtn}
          activeOpacity={0.85}
          onPress={onCreateAnother}
        >
          <Text style={styles.primaryText}>Nhập thêm phiếu khác</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.secondaryBtn} activeOpacity={0.85} onPress={onGoHome}>
          <Text style={styles.secondaryText}>Về trang chủ</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const SummaryRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <View style={styles.summaryRow}>
    <Text style={styles.summaryLabel}>{label}</Text>
    <Text style={styles.summaryValue} numberOfLines={1}>
      {value}
    </Text>
  </View>
);

const StockThumb: React.FC<{ sku: string }> = ({ sku }) => {
  const source = useProductImage(sku);
  if (!source) {
    return (
      <View style={[styles.thumb, styles.thumbEmpty]}>
        <Ionicons name="cube-outline" size={16} color={Colors.textMuted} />
      </View>
    );
  }
  return <Image source={source} style={styles.thumb} resizeMode="cover" />;
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 24,
  },
  iconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    color: Colors.textPrimary,
    textAlign: 'center',
    marginTop: 14,
  },
  subtitle: {
    fontSize: 12,
    color: Colors.textSecondary,
    textAlign: 'center',
    lineHeight: 17,
    marginTop: 6,
    paddingHorizontal: 12,
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    padding: 14,
    marginTop: 16,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 5,
  },
  summaryLabel: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  summaryValue: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textPrimary,
    textAlign: 'right',
  },
  divider: {
    height: 1,
    backgroundColor: Colors.borderLight,
    marginVertical: 10,
  },
  summaryTotalLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  summaryTotalValue: {
    fontSize: 20,
    fontWeight: '800',
    color: Colors.primary,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginTop: 18,
    marginBottom: 4,
  },
  stockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
  },
  thumb: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
  },
  thumbEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  stockInfo: {
    flex: 1,
  },
  stockNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stockName: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  newBadge: {
    backgroundColor: Colors.primaryLight,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  newBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    color: Colors.primary,
  },
  stockMeta: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 3,
  },
  deltaPill: {
    backgroundColor: Colors.primaryLight,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  deltaText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primary,
  },
  footer: {
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    backgroundColor: Colors.surface,
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
  },
  primaryBtn: {
    height: 48,
    borderRadius: 14,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  secondaryBtn: {
    height: 48,
    borderRadius: 14,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
});
