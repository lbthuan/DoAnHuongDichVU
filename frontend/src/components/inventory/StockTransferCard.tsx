import React from "react";
import { View, Text, StyleSheet, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Colors } from "../../constants/Colors";
import { StockTransferNote, StockTransferStatus } from "../../types";
import { formatDateTime } from "../../utils/format";

const STATUS_CONFIG: Record<
  StockTransferStatus,
  { label: string; bg: string; text: string }
> = {
  PENDING: { label: "Chờ nhận", bg: "#FEF3C7", text: "#92400E" },
  RECEIVED: { label: "Đã nhận", bg: "#DCFCE7", text: "#166534" },
  SHORTAGE: { label: "Báo thiếu", bg: "#FFEDD5", text: "#9A3412" },
  CANCELLED: { label: "Đã huỷ", bg: "#FEE2E2", text: "#991B1B" },
};

interface StockTransferCardProps {
  note: StockTransferNote;
  branchName: (branchId?: string) => string;
  /** Chỉ truyền khi phiếu đang chờ và hàng về đúng chi nhánh đang xem */
  onReceive?: () => void;
  onReportShortage?: () => void;
  onCancel?: () => void;
  /** Sửa phiếu nhập đã lưu (chỉ truyền khi được phép sửa) */
  onEdit?: () => void;
}

export const StockTransferCard: React.FC<StockTransferCardProps> = ({
  note,
  branchName,
  onReceive,
  onReportShortage,
  onCancel,
  onEdit,
}) => {
  const status = STATUS_CONFIG[note.status];
  const isImport = note.type === "IMPORT";
  const isPending = note.status === "PENDING";
  const canRespond = isPending && !!onReceive;
  const fromBranchName = note.fromBranchName ?? branchName(note.fromBranchId);
  const toBranchName = note.toBranchName ?? branchName(note.toBranchId);

  const shortageLines = (note.shortageItems ?? []).filter(
    (line) => line.missingQuantity > 0,
  );
  const totalMissing = shortageLines.reduce(
    (sum, line) => sum + line.missingQuantity,
    0,
  );
  const totalExpected = (note.shortageItems ?? []).reduce(
    (sum, line) => sum + line.expectedQuantity,
    0,
  );

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.codeRow}>
          <View
            style={[
              styles.typeIcon,
              isImport ? styles.typeIconImport : styles.typeIconTransfer,
            ]}
          >
            <Ionicons
              name={isImport ? "download-outline" : "swap-horizontal-outline"}
              size={16}
              color={isImport ? Colors.primary : "#1E40AF"}
            />
          </View>
          <View>
            <Text style={styles.code}>{note.code}</Text>
            <Text style={styles.typeText}>
              {isImport ? "Phiếu nhập kho" : "Phiếu chuyển kho"}
            </Text>
          </View>
        </View>

        <View style={[styles.badge, { backgroundColor: status.bg }]}>
          <Text style={[styles.badgeText, { color: status.text }]}>
            {status.label}
          </Text>
        </View>
      </View>

      <View style={styles.metaBlock}>
        <Text style={styles.metaLine}>
          {isImport
            ? `Nhập về ${toBranchName}`
            : `${fromBranchName} → ${toBranchName}`}
        </Text>
        <View style={styles.timeRow}>
          <Ionicons name="time-outline" size={13} color={Colors.primary} />
          <Text style={styles.timeText}>{formatDateTime(note.createdAt)}</Text>
        </View>
        <Text style={styles.metaMuted}>Tạo bởi {note.createdByName}</Text>
        {!!note.handlerName && (
          <Text style={styles.metaMuted}>
            Người chuyển: {note.handlerName}
            {note.receiverName ? ` · Người nhận: ${note.receiverName}` : ""}
          </Text>
        )}
      </View>

      <View style={styles.itemsBlock}>
        {note.items.map((item) => (
          <View key={item.itemId} style={styles.itemRow}>
            <View style={styles.itemDescription}>
              <Text style={styles.itemName} numberOfLines={1}>
                {item.itemName}
              </Text>
              {!!item.expiryDate && (
                <Text style={styles.expiryText}>
                  HSD: {item.expiryDate.split("-").reverse().join("/")}
                </Text>
              )}
            </View>
            <Text style={styles.itemQty}>
              ×{item.quantity} {item.unit}
            </Text>
          </View>
        ))}
      </View>

      {!!note.note && <Text style={styles.note}>{note.note}</Text>}

      {!!onEdit && (
        <TouchableOpacity
          style={styles.editBtn}
          activeOpacity={0.8}
          onPress={onEdit}
        >
          <Ionicons name="create-outline" size={16} color={Colors.primary} />
          <Text style={styles.editText}>Sửa phiếu nhập</Text>
        </TouchableOpacity>
      )}

      {shortageLines.length > 0 && (
        <View style={styles.shortageBlock}>
          <View style={styles.shortageHeader}>
            <Ionicons
              name="alert-circle-outline"
              size={14}
              color={Colors.warningOrange}
            />
            <Text style={styles.shortageTitle}>Hàng thiếu đã báo</Text>
            <Text style={styles.shortageTotal}>
              Thiếu {totalMissing}/{totalExpected}
            </Text>
          </View>

          {shortageLines.map((line) => (
            <View key={line.itemId} style={styles.shortageRow}>
              <Text style={styles.shortageName} numberOfLines={1}>
                {line.itemName}
              </Text>
              <Text style={styles.shortageQty}>
                Thiếu {line.missingQuantity} · Nhận {line.receivedQuantity}/
                {line.expectedQuantity}
              </Text>
            </View>
          ))}

          {!!note.shortageNote && (
            <Text style={styles.shortageNoteText}>“{note.shortageNote}”</Text>
          )}
        </View>
      )}

      {canRespond && (
        <>
          <View style={styles.actionsRow}>
            <TouchableOpacity
              style={[styles.btn, styles.btnCancel]}
              activeOpacity={0.8}
              onPress={onCancel}
            >
              <Text style={styles.cancelBtnText}>Hủy phiếu</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.btn, styles.btnWarn]}
              activeOpacity={0.8}
              onPress={onReportShortage}
            >
              <Text style={styles.btnWarnText}>Báo thiếu</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.btn, styles.btnPrimary]}
              activeOpacity={0.85}
              onPress={onReceive}
            >
              <Text style={styles.btnPrimaryText}>Xác nhận</Text>
            </TouchableOpacity>
          </View>
        </>
      )}

      {isPending && !canRespond && (
        <Text style={styles.waitingText}>Đang chờ {toBranchName} xác nhận</Text>
      )}

      {!isPending && !!note.handledByName && (
        <Text style={styles.handledText}>Xử lý bởi {note.handledByName}</Text>
      )}
    </View>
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
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  codeRow: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
  },
  typeIcon: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  typeIconImport: {
    backgroundColor: "#EBF4F0",
  },
  typeIconTransfer: {
    backgroundColor: "#DBEAFE",
  },
  code: {
    fontSize: 14,
    fontWeight: "700",
    color: Colors.textPrimary,
  },
  typeText: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 1,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    marginLeft: 8,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: "700",
  },
  metaBlock: {
    marginTop: 12,
  },
  metaLine: {
    fontSize: 12,
    fontWeight: "600",
    color: Colors.textPrimary,
  },
  metaMuted: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  timeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginTop: 5,
  },
  timeText: {
    fontSize: 12,
    fontWeight: "700",
    color: Colors.primary,
  },
  itemsBlock: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 3,
  },
  itemName: {
    fontSize: 13,
    color: Colors.textPrimary,
    flex: 1,
    paddingRight: 10,
  },
  itemDescription: {
    flex: 1,
    paddingRight: 10,
  },
  expiryText: {
    marginTop: 2,
    fontSize: 10,
    fontWeight: "600",
    color: Colors.warningOrange,
  },
  itemQty: {
    fontSize: 12,
    fontWeight: "700",
    color: Colors.textSecondary,
  },
  note: {
    fontSize: 12,
    color: Colors.textSecondary,
    fontStyle: "italic",
    marginTop: 8,
  },
  editBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 42,
    marginTop: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.primaryBorder,
    backgroundColor: "#F4FAF6",
  },
  editText: {
    fontSize: 13,
    fontWeight: "700",
    color: Colors.primary,
  },
  actionsRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
  },
  btn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
    paddingVertical: 6,
  },
  btnCancel: {
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FECACA",
  },
  cancelBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: Colors.statusCancelled,
    textAlign: "center",
  },
  btnWarn: {
    backgroundColor: Colors.warningBg,
    borderWidth: 1,
    borderColor: Colors.warningBorder,
  },
  btnWarnText: {
    fontSize: 13,
    fontWeight: "700",
    color: Colors.warningOrange,
  },
  btnPrimary: {
    backgroundColor: Colors.primary,
  },
  btnPrimaryText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  waitingText: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 10,
  },
  handledText: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 10,
  },
  shortageBlock: {
    marginTop: 10,
    backgroundColor: "#FDF9EC",
    borderWidth: 1,
    borderColor: "#F3E6C4",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  shortageHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 6,
  },
  shortageTitle: {
    flex: 1,
    fontSize: 11,
    fontWeight: "800",
    color: Colors.warningOrange,
  },
  shortageTotal: {
    fontSize: 11,
    fontWeight: "700",
    color: Colors.warningOrange,
  },
  shortageRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingVertical: 2,
  },
  shortageName: {
    flex: 1,
    fontSize: 12,
    color: Colors.textPrimary,
  },
  shortageQty: {
    fontSize: 11,
    fontWeight: "700",
    color: "#9A3412",
  },
  shortageNoteText: {
    fontSize: 11,
    fontStyle: "italic",
    color: Colors.textSecondary,
    marginTop: 6,
  },
});
