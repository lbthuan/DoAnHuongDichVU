import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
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
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../constants/Colors';
import { useApp } from '../context/AppContext';
import { authService } from '../services/api/authService';
import { Branch, InventoryItem, Staff, StockTransferNote } from '../types';
import { formatCompactCurrency } from '../utils/format';

type PickerKind = 'product' | 'branch' | 'receiver';

interface TransferLine {
  key: string;
  itemId: string;
  quantity: number;
}

const newLine = (index: number): TransferLine => ({
  key: `line-${Date.now()}-${index}`,
  itemId: '',
  quantity: 1,
});

/** PCK-102 -> PCK-103 (lấy số lớn nhất trong danh sách phiếu chuyển hiện có) */
const nextTransferCode = (notes: StockTransferNote[]): string => {
  const max = notes
    .filter((note) => note.type === 'TRANSFER')
    .reduce((acc, note) => {
      const parsed = Number.parseInt(note.code.replace(/\D/g, ''), 10);
      return Number.isNaN(parsed) ? acc : Math.max(acc, parsed);
    }, 100);
  return `PCK-${max + 1}`;
};

export default function CreateTransferScreen() {
  const {
    currentBranch,
    allBranches,
    currentUser,
    transfers,
    inventory,
    staff,
    addTransfer,
    can,
  } = useApp();
  const canViewPrices = can('pricing');
  const canViewStaff = can('staff');

  /** Toàn bộ chi nhánh của hệ thống (không chỉ chi nhánh được phân công) */
  const [branchOptions, setBranchOptions] = useState<Branch[]>([]);

  useEffect(() => {
    let cancelled = false;
    authService
      .getAllBranches()
      .then((branches) => {
        if (!cancelled) setBranchOptions(branches);
      })
      .catch(() => {
        // Không tải được danh mục đầy đủ: tạm dùng chi nhánh đang có trong phiên.
        if (!cancelled) setBranchOptions(allBranches);
      });
    return () => {
      cancelled = true;
    };
  }, [allBranches]);

  const branchPool = branchOptions.length > 0 ? branchOptions : allBranches;
  const otherBranches = useMemo(
    () => branchPool.filter((branch) => branch.id !== currentBranch.id),
    [branchPool, currentBranch.id]
  );

  // Mặc định chọn chi nhánh đầu tiên khi danh mục chi nhánh vừa tải xong.
  const [selectedToBranchId, setToBranchId] = useState('');
  const toBranchId = selectedToBranchId || otherBranches[0]?.id || '';
  const [lines, setLines] = useState<TransferLine[]>([newLine(0)]);
  const [receiverId, setReceiverId] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [picker, setPicker] = useState<{ kind: PickerKind; lineKey?: string } | null>(null);

  const sourceItems = useMemo(
    () => inventory.filter((item) => item.branchId === currentBranch.id),
    [inventory, currentBranch.id]
  );

  const destStaff = useMemo(
    () =>
      staff.filter(
        (member) =>
          (member.branchIds?.length ? member.branchIds : [member.branchId]).includes(toBranchId) &&
          member.status === 'ACTIVE'
      ),
    [staff, toBranchId]
  );

  const destBranch = branchPool.find((branch) => branch.id === toBranchId);
  const receiver = staff.find((member) => member.id === receiverId);

  const itemOf = (line: TransferLine): InventoryItem | undefined =>
    sourceItems.find((item) => item.id === line.itemId);

  const filledLines = lines.filter((line) => !!itemOf(line));
  const totalQuantity = filledLines.reduce((sum, line) => sum + line.quantity, 0);
  const totalValue = filledLines.reduce(
    (sum, line) => sum + line.quantity * (itemOf(line)?.price ?? 0),
    0
  );

  const canSubmit =
    toBranchId !== currentBranch.id && filledLines.length > 0 && !submitting;

  const updateLine = (key: string, patch: Partial<TransferLine>) => {
    setLines((prev) => prev.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  };

  const pickProduct = (key: string, item: InventoryItem) => {
    updateLine(key, { itemId: item.id, quantity: 1 });
  };

  const changeQuantity = (key: string, delta: number) => {
    setLines((prev) =>
      prev.map((line) => {
        if (line.key !== key) return line;
        const stock = sourceItems.find((item) => item.id === line.itemId)?.currentStock ?? 1;
        const next = Math.min(Math.max(1, line.quantity + delta), Math.max(1, stock));
        return { ...line, quantity: next };
      })
    );
  };

  const addLine = () => setLines((prev) => [...prev, newLine(prev.length)]);

  const removeLine = (key: string) =>
    setLines((prev) => (prev.length === 1 ? prev : prev.filter((line) => line.key !== key)));

  const changeDestination = (branchId: string) => {
    setToBranchId(branchId);
    setReceiverId('');
  };

  const submitTransfer = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await addTransfer({
        code: nextTransferCode(transfers),
        type: 'TRANSFER',
        status: 'PENDING',
        fromBranchId: currentBranch.id,
        toBranchId,
        createdByName: currentUser.name,
        handlerName: currentUser.name,
        receiverName: receiver?.name,
        items: filledLines.map((line) => {
          const item = itemOf(line) as InventoryItem;
          return {
            itemId: item.id,
            itemName: item.name,
            quantity: line.quantity,
            unit: item.unit,
          };
        }),
        note: note.trim() || undefined,
      });

      router.back();
    } catch {
      // Lỗi đã được ToastContext hiển thị
    } finally {
      setSubmitting(false);
    }
  };

  /** Bắt buộc xác nhận trước khi tạo phiếu chuyển kho. */
  const handleSubmit = () => {
    if (!canSubmit) return;
    Alert.alert(
      'Tạo phiếu chuyển kho?',
      `${filledLines.length} mặt hàng · ${totalQuantity} đơn vị\n${currentBranch.name} → ${destBranch?.name ?? 'chi nhánh nhận'}`,
      [
        { text: 'Kiểm tra lại', style: 'cancel' },
        { text: 'Tạo phiếu', onPress: () => void submitTransfer() },
      ]
    );
  };

  const pickerTitle: Record<PickerKind, string> = {
    product: 'Chọn sản phẩm',
    branch: 'Chi nhánh nhận hàng',
    receiver: 'Người nhận tại chi nhánh',
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <View style={styles.topBarText}>
          <Text style={styles.topBarTitle}>Chuyển hàng</Text>
          <Text style={styles.topBarSubtitle}>Tạo phiếu chuyển kho giữa các chi nhánh</Text>
        </View>
        <TouchableOpacity
          style={styles.backBtn}
          hitSlop={8}
          activeOpacity={0.7}
          onPress={() => router.back()}
        >
          <Ionicons name="chevron-back" size={22} color={Colors.textPrimary} />
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Tuyến chuyển */}
          <Text style={[styles.sectionTitle, styles.sectionTitleFirst]}>Tuyến chuyển</Text>

          <View style={styles.card}>
            <View style={styles.routeRow}>
              <View style={styles.routeIcon}>
                <Ionicons name="business-outline" size={16} color={Colors.primary} />
              </View>
              <View style={styles.routeText}>
                <Text style={styles.routeLabel}>Từ chi nhánh</Text>
                <Text style={styles.routeValue}>{currentBranch.name}</Text>
              </View>
            </View>

            <View style={styles.routeDivider}>
              <View style={styles.routeDividerLine} />
              <Ionicons name="arrow-down" size={14} color={Colors.textMuted} />
              <View style={styles.routeDividerLine} />
            </View>

            <TouchableOpacity
              style={styles.routeRow}
              activeOpacity={0.8}
              onPress={() => setPicker({ kind: 'branch' })}
            >
              <View style={[styles.routeIcon, styles.routeIconDest]}>
                <Ionicons name="flag-outline" size={16} color="#1E40AF" />
              </View>
              <View style={styles.routeText}>
                <Text style={styles.routeLabel}>Đến chi nhánh</Text>
                <Text style={styles.routeValue}>{destBranch?.name ?? 'Chọn chi nhánh'}</Text>
              </View>
              <Ionicons name="chevron-down" size={18} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {/* Hàng chuyển */}
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitleInline}>Hàng chuyển</Text>
            <Text style={styles.sectionValue}>
              {filledLines.length} sản phẩm · {totalQuantity} đơn vị
            </Text>
          </View>

          <View style={styles.card}>
            {lines.map((line, index) => {
              const item = itemOf(line);
              return (
                <View key={line.key} style={index > 0 ? styles.lineWrapperSpaced : undefined}>
                  <View style={styles.lineHeader}>
                    <Text style={styles.lineIndex}>Sản phẩm {index + 1}</Text>
                    {lines.length > 1 && (
                      <TouchableOpacity
                        hitSlop={8}
                        activeOpacity={0.7}
                        onPress={() => removeLine(line.key)}
                      >
                        <Ionicons name="close-circle" size={18} color={Colors.textMuted} />
                      </TouchableOpacity>
                    )}
                  </View>

                  <TouchableOpacity
                    style={styles.selectBox}
                    activeOpacity={0.8}
                    onPress={() => setPicker({ kind: 'product', lineKey: line.key })}
                  >
                    <View style={styles.flex}>
                      <Text
                        style={item ? styles.productName : styles.selectPlaceholder}
                        numberOfLines={1}
                      >
                        {item ? item.name : 'Chọn sản phẩm trong kho'}
                      </Text>
                      <Text style={styles.productMeta} numberOfLines={1}>
                        {item
                          ? `${item.sku} · Tồn ${item.currentStock} ${item.unit}`
                          : 'Chỉ hiển thị hàng có trong chi nhánh này'}
                      </Text>
                    </View>
                    <Ionicons name="chevron-down" size={18} color={Colors.textSecondary} />
                  </TouchableOpacity>

                  {!!item && (
                    <View style={styles.qtyRow}>
                      <View>
                        <Text style={styles.qtyLabel}>Số lượng chuyển</Text>
                        <Text style={styles.qtyHint}>
                          Còn lại sau chuyển: {item.currentStock - line.quantity} {item.unit}
                        </Text>
                      </View>
                      <View style={styles.stepper}>
                        <TouchableOpacity
                          style={styles.stepperBtn}
                          activeOpacity={0.7}
                          onPress={() => changeQuantity(line.key, -1)}
                        >
                          <Ionicons name="remove" size={16} color={Colors.primary} />
                        </TouchableOpacity>
                        <Text style={styles.stepperValue}>{line.quantity}</Text>
                        <TouchableOpacity
                          style={styles.stepperBtn}
                          activeOpacity={0.7}
                          onPress={() => changeQuantity(line.key, 1)}
                        >
                          <Ionicons name="add" size={16} color={Colors.primary} />
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </View>
              );
            })}

            <TouchableOpacity style={styles.addLineBtn} activeOpacity={0.8} onPress={addLine}>
              <Ionicons name="add" size={18} color={Colors.primary} />
              <Text style={styles.addLineText}>Thêm sản phẩm</Text>
            </TouchableOpacity>
          </View>

          {/* Người thực hiện */}
          <Text style={styles.sectionTitle}>Người thực hiện</Text>

          <View style={styles.card}>
            <View>
              <Text style={styles.fieldLabel}>Người chuyển hàng</Text>
              {/* Người chuyển mặc định là tài khoản đang đăng nhập, không cho đổi */}
              <View style={styles.selectBox}>
                <View style={styles.flex}>
                  <Text style={styles.productName} numberOfLines={1}>
                    {currentUser.name}
                  </Text>
                  <Text style={styles.productMeta} numberOfLines={1}>
                    {currentBranch.name}
                  </Text>
                </View>
                <Ionicons name="lock-closed-outline" size={16} color={Colors.textMuted} />
              </View>
            </View>

            {canViewStaff && (
              <View>
                <Text style={styles.fieldLabel}>Người nhận tại chi nhánh</Text>
                <TouchableOpacity
                  style={styles.selectBox}
                  activeOpacity={0.8}
                  onPress={() => setPicker({ kind: 'receiver' })}
                >
                  <View style={styles.flex}>
                    <Text
                      style={receiver ? styles.productName : styles.selectPlaceholder}
                      numberOfLines={1}
                    >
                      {receiver ? receiver.name : 'Không bắt buộc'}
                    </Text>
                    <Text style={styles.productMeta} numberOfLines={1}>
                      {receiver ? `${receiver.code} · ${receiver.role}` : destBranch?.name ?? '--'}
                    </Text>
                  </View>
                  <Ionicons name="chevron-down" size={18} color={Colors.textSecondary} />
                </TouchableOpacity>
              </View>
            )}

            <View>
              <Text style={styles.fieldLabel}>Ghi chú</Text>
              <TextInput
                style={styles.noteInput}
                value={note}
                onChangeText={setNote}
                placeholder="VD: Bổ sung hàng cho chi nhánh trước cuối tuần"
                placeholderTextColor={Colors.textMuted}
                multiline
                numberOfLines={3}
                textAlignVertical="top"
              />
            </View>
          </View>

          <View style={styles.infoBanner}>
            <View style={styles.infoIcon}>
              <Ionicons name="information-circle-outline" size={16} color={Colors.primary} />
            </View>
            <Text style={styles.infoText}>
              Phiếu được gửi ở trạng thái chờ. Tồn kho hai chi nhánh chỉ cập nhật sau khi chi
              nhánh nhận xác nhận đã nhận hàng.
            </Text>
          </View>
        </ScrollView>

        <View style={styles.footer}>
          <TouchableOpacity
            style={[styles.submitBtn, !canSubmit && styles.submitBtnDisabled]}
            activeOpacity={0.85}
            disabled={!canSubmit}
            onPress={handleSubmit}
          >
            <Ionicons name="swap-horizontal" size={20} color="#FFFFFF" />
            <Text style={styles.submitText}>Tạo phiếu chuyển</Text>
          </TouchableOpacity>
          <Text style={styles.footerNote} numberOfLines={1}>
            {filledLines.length > 0
              ? `${filledLines.length} sản phẩm · ${totalQuantity} đơn vị${
                  canViewPrices ? ` · ${formatCompactCurrency(totalValue)}` : ''
                }`
              : 'Chọn ít nhất một sản phẩm để chuyển'}
          </Text>
        </View>
      </KeyboardAvoidingView>

      {/* Bảng chọn dùng chung */}
      <Modal
        visible={!!picker}
        transparent
        animationType="fade"
        onRequestClose={() => setPicker(null)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setPicker(null)}
        >
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>{picker ? pickerTitle[picker.kind] : ''}</Text>
            <ScrollView style={styles.sheetList} showsVerticalScrollIndicator={false}>
              {picker?.kind === 'branch' &&
                otherBranches.map((branch) => {
                  const isSelected = branch.id === toBranchId;
                  return (
                    <TouchableOpacity
                      key={branch.id}
                      style={[styles.option, isSelected && styles.optionActive]}
                      onPress={() => {
                        changeDestination(branch.id);
                        setPicker(null);
                      }}
                    >
                      <View style={styles.flex}>
                        <Text style={[styles.optionTitle, isSelected && styles.optionTitleActive]}>
                          {branch.name}
                        </Text>
                        <Text style={styles.optionMeta} numberOfLines={1}>
                          {branch.address}
                        </Text>
                      </View>
                      {isSelected && (
                        <Ionicons name="checkmark" size={18} color={Colors.primary} />
                      )}
                    </TouchableOpacity>
                  );
                })}

              {picker?.kind === 'product' &&
                sourceItems.map((item) => {
                  const isOut = item.currentStock === 0;
                  const currentLine = lines.find((line) => line.key === picker.lineKey);
                  const isSelected = currentLine?.itemId === item.id;
                  return (
                    <TouchableOpacity
                      key={item.id}
                      disabled={isOut}
                      style={[
                        styles.option,
                        isSelected && styles.optionActive,
                        isOut && styles.optionDisabled,
                      ]}
                      onPress={() => {
                        if (picker.lineKey) pickProduct(picker.lineKey, item);
                        setPicker(null);
                      }}
                    >
                      <View style={styles.flex}>
                        <Text
                          style={[
                            styles.optionTitle,
                            isSelected && styles.optionTitleActive,
                            isOut && styles.optionTitleMuted,
                          ]}
                        >
                          {item.name}
                        </Text>
                        <Text style={styles.optionMeta} numberOfLines={1}>
                          {item.sku} · Tồn {item.currentStock} {item.unit}
                        </Text>
                      </View>
                      {isOut ? (
                        <Text style={styles.outTag}>Hết hàng</Text>
                      ) : (
                        isSelected && <Ionicons name="checkmark" size={18} color={Colors.primary} />
                      )}
                    </TouchableOpacity>
                  );
                })}

              {picker?.kind === 'receiver' &&
                destStaff.map((staff: Staff) => {
                  const isSelected = staff.id === receiverId;
                  return (
                    <TouchableOpacity
                      key={staff.id}
                      style={[styles.option, isSelected && styles.optionActive]}
                      onPress={() => {
                        setReceiverId(staff.id);
                        setPicker(null);
                      }}
                    >
                      <View style={styles.avatar}>
                        <Text style={styles.avatarText}>{staff.code.slice(-3)}</Text>
                      </View>
                      <View style={styles.flex}>
                        <Text style={[styles.optionTitle, isSelected && styles.optionTitleActive]}>
                          {staff.name}
                        </Text>
                        <Text style={styles.optionMeta}>
                          {staff.code} · {staff.role}
                        </Text>
                      </View>
                      {isSelected && (
                        <Ionicons name="checkmark" size={18} color={Colors.primary} />
                      )}
                    </TouchableOpacity>
                  );
                })}

              {picker?.kind === 'receiver' && destStaff.length === 0 && (
                <Text style={styles.emptyText}>
                  Chi nhánh này chưa có nhân viên đang hoạt động.
                </Text>
              )}
            </ScrollView>
          </View>
        </TouchableOpacity>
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
  topBar: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 56,
    paddingTop: 10,
    paddingBottom: 16,
    position: 'relative',
  },
  backBtn: {
    position: 'absolute',
    left: 12,
    top: 0,
    bottom: 0,
    width: 40,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBarText: {
    alignItems: 'center',
  },
  topBarTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: Colors.textPrimary,
    letterSpacing: -0.3,
    textAlign: 'center',
  },
  topBarSubtitle: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 3,
    textAlign: 'center',
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginTop: 22,
    marginBottom: 10,
  },
  sectionTitleFirst: {
    marginTop: 4,
  },
  sectionTitleInline: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    marginTop: 22,
    marginBottom: 10,
  },
  sectionValue: {
    fontSize: 11,
    color: Colors.textSecondary,
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 16,
    gap: 14,
  },
  routeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  routeIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#EBF4F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  routeIconDest: {
    backgroundColor: '#DBEAFE',
  },
  routeText: {
    flex: 1,
  },
  routeLabel: {
    fontSize: 11,
    color: Colors.textSecondary,
  },
  routeValue: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginTop: 2,
  },
  routeDivider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 16,
  },
  routeDividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: Colors.borderLight,
  },
  lineWrapperSpaced: {
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
    paddingTop: 14,
  },
  lineHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  lineIndex: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  selectBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    backgroundColor: '#F6F7F5',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E9ECE6',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  selectPlaceholder: {
    fontSize: 14,
    color: Colors.textMuted,
  },
  productName: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  productMeta: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  qtyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
  },
  qtyLabel: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  qtyHint: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 2,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F6F7F5',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E9ECE6',
    padding: 3,
  },
  stepperBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: Colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperValue: {
    minWidth: 36,
    textAlign: 'center',
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  addLineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: Colors.primaryBorder,
    backgroundColor: '#F4FAF6',
  },
  addLineText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primary,
  },
  fieldLabel: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginBottom: 6,
  },
  noteInput: {
    minHeight: 84,
    backgroundColor: '#F6F7F5',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E9ECE6',
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 12,
    fontSize: 14,
    color: Colors.textPrimary,
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#F1F7F3',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DDEBE1',
    padding: 12,
    marginTop: 16,
  },
  infoIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#E1F0E6',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  infoText: {
    flex: 1,
    fontSize: 11,
    color: Colors.textSecondary,
    lineHeight: 16,
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 12,
    backgroundColor: Colors.background,
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 50,
    borderRadius: 14,
    backgroundColor: Colors.primary,
  },
  submitBtnDisabled: {
    opacity: 0.45,
  },
  submitText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  footerNote: {
    fontSize: 11,
    color: Colors.textMuted,
    textAlign: 'center',
    marginTop: 10,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  sheet: {
    width: '100%',
    maxHeight: '75%',
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 16,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginBottom: 12,
  },
  sheetList: {
    maxHeight: 420,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 10,
    marginBottom: 6,
  },
  optionActive: {
    backgroundColor: Colors.primaryLight,
  },
  optionDisabled: {
    opacity: 0.55,
  },
  optionTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  optionTitleActive: {
    color: Colors.primary,
    fontWeight: '700',
  },
  optionTitleMuted: {
    color: Colors.textMuted,
  },
  optionMeta: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  outTag: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.statusCancelled,
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primary,
  },
  emptyText: {
    fontSize: 12,
    color: Colors.textSecondary,
    textAlign: 'center',
    paddingVertical: 16,
  },
});
