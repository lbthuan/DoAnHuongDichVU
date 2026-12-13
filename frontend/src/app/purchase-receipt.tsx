import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { Colors } from '../constants/Colors';
import { useApp } from '../context/AppContext';
import { InventoryItem } from '../types';
import { formatCurrency, formatDate } from '../utils/format';
import { getLastImportPrice, ItemPickerModal } from '../components/purchase/ItemPickerModal';
import { NewProductDraft, NewProductModal } from '../components/purchase/NewProductModal';
import { cacheProductImage, useProductImage } from '../hooks/useProductImage';
import { purchaseDraftService } from '../services/api/purchaseDraftService';
import { ApiError } from '../services/api/apiClient';
import {
  PurchaseSuccessView,
  ReceiptSummary,
} from '../components/purchase/PurchaseSuccessView';

const onlyDigits = (value: string): string => value.replace(/[^0-9]/g, '').slice(0, 12);

const displayDigits = (digits: string): string =>
  digits ? Number(digits).toLocaleString('vi-VN') : '';

const validExpiryDate = (value?: string): boolean => {
  if (!value?.trim()) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value && value >= today;
};

/** Mốc thời gian để ngoài phạm vi render (rules of hooks: không gọi Date trong lúc render) */
const RECEIPT_DATE = formatDate(new Date());
const DEFAULT_QUANTITY = 10;
const MAX_QUANTITY = 999;

const SUPPLIERS = [
  'Công ty TNHH Nước giải khát Sài Gòn',
  'Nhà phân phối Vinamilk TP.HCM',
  'Công ty TNHH Thực phẩm Á Châu',
  'Nhà phân phối Unilever Việt Nam',
];

const SUPPLIER_BY_CATEGORY: Record<string, string> = {
  'Đồ uống': SUPPLIERS[0],
  'Sữa & trứng': SUPPLIERS[1],
  'Thực phẩm': SUPPLIERS[2],
  'Bánh kẹo': SUPPLIERS[2],
  'Gia vị': SUPPLIERS[2],
  'Hóa phẩm': SUPPLIERS[3],
};

const nextReceiptCode = (): string => {
  const timePart = Date.now().toString(36).toUpperCase().slice(-5).padStart(5, '0');
  const randomPart = Math.floor(Math.random() * 36 ** 3).toString(36).toUpperCase().padStart(3, '0');
  return `PN-${timePart}${randomPart}`;
};

let lineSequence = 0;
const nextLineKey = (): string => `pl-${++lineSequence}`;

interface PurchaseLine {
  key: string;
  /** Id dòng tồn kho — chỉ có khi mở phiếu đã lưu để sửa */
  itemId?: string;
  sku: string;
  name: string;
  unit: string;
  stock: number;
  quantity: number;
  priceDigits: string;
  expiryDate?: string;
  supplier: string;
  isNew?: boolean;
  sellingPrice?: number;
  category?: string;
  barcode?: string;
  capacityWeight?: string;
  appearanceDescription?: string;
  imageBase64?: string;
  imageMimeType?: string;
}

const lineFromItem = (
  item: InventoryItem,
  quantity = DEFAULT_QUANTITY
): PurchaseLine => ({
  key: nextLineKey(),
  sku: item.sku,
  name: item.name,
  unit: item.unit,
  stock: item.currentStock,
  quantity,
  // Giá nhập của lần trước: mỗi lần nhập có thể khác nên điền sẵn để sửa nếu cần.
  priceDigits: String(getLastImportPrice(item) ?? ''),
  supplier: SUPPLIER_BY_CATEGORY[item.category] ?? SUPPLIERS[0],
  category: item.category,
});

export default function PurchaseScreen() {
  const {
    currentUser,
    allBranches,
    currentBranch,
    inventory,
    transfers,
    submitPurchase,
    updatePurchase,
  } = useApp();

  /* Tham số do màn chọn mặt hàng truyền sang: mã sản phẩm vừa bấm, hoặc tên cần tạo mới */
  const params = useLocalSearchParams<{
    sku?: string;
    newName?: string;
    barcode?: string;
    draftId?: string;
    editId?: string;
  }>();
  const initialSku = typeof params.sku === 'string' ? params.sku : undefined;
  const initialNewName = typeof params.newName === 'string' ? params.newName : '';
  const initialBarcode = typeof params.barcode === 'string' ? params.barcode : '';
  /** Nháp đang mở lại từ danh sách nháp đã lưu */
  const draftParam = typeof params.draftId === 'string' ? params.draftId : undefined;
  /** Phiếu nhập đã lưu đang sửa (nhập sai số lượng/giá) */
  const editNoteId = typeof params.editId === 'string' ? params.editId : undefined;
  const editNote = editNoteId
    ? transfers.find((entry) => entry.id === editNoteId)
    : undefined;

  const [code, setCode] = useState<string>(() => editNote?.code ?? nextReceiptCode());
  const [branchId, setBranchId] = useState(editNote?.toBranchId ?? currentBranch.id);
  const [branchOpen, setBranchOpen] = useState(false);
  const [receiver, setReceiver] = useState(
    editNote?.receiverName ??
      `${currentUser.name} · ${
        currentUser.staffRole ||
        (currentUser.role === 'ADMIN'
          ? 'Quản trị viên'
          : currentUser.role === 'MANAGER'
            ? 'Quản lý chi nhánh'
            : 'Nhân viên')
      }`
  );
  const [note, setNote] = useState(editNote?.note ?? '');
  const [lines, setLines] = useState<PurchaseLine[]>(() => {
    // Sửa phiếu đã lưu: điền lại đúng các dòng hàng và số lượng đã nhập.
    if (editNote) {
      return editNote.items.map((item) => {
        const row = inventory.find(
          (entry) => entry.id === item.itemId && entry.branchId === editNote.toBranchId
        );
        return {
          key: nextLineKey(),
          itemId: item.itemId,
          sku: row?.sku ?? item.itemId,
          name: item.itemName,
          unit: item.unit,
          // Tồn hiện tại đã gồm lần nhập này → lùi lại để hiện đúng "trước → sau".
          stock: Math.max(0, (row?.currentStock ?? item.quantity) - item.quantity),
          quantity: item.quantity,
          priceDigits: String(item.importPrice ?? ''),
          expiryDate: item.expiryDate,
          supplier: SUPPLIER_BY_CATEGORY[row?.category ?? ''] ?? SUPPLIERS[0],
          category: row?.category,
        };
      });
    }
    const picked = initialSku
      ? inventory.find(
          (item) => item.sku === initialSku && item.branchId === currentBranch.id
        )
      : undefined;
    if (picked) return [lineFromItem(picked, 1)];
    /* Phiếu mới hoàn toàn: không tự điền sẵn mặt hàng nào */
    return [];
  });
  const [pickerOpen, setPickerOpen] = useState(false);
  // Tạo sản phẩm mới chỉ cần quyền nhập hàng; giá bán do hệ thống tự tính.
  const [formOpen, setFormOpen] = useState(!!initialNewName || !!initialBarcode);
  const [pendingName, setPendingName] = useState(initialNewName);
  const [supplierPickerKey, setSupplierPickerKey] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ReceiptSummary | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** Id nháp đã lưu trên server (null = chưa lưu lần nào) */
  const draftIdRef = useRef<string | null>(draftParam ?? null);
  /** Đã hủy hoặc đã lưu xong → không tự lưu nháp nữa */
  const finishedRef = useRef(false);
  const [draftState, setDraftState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [draftLoading, setDraftLoading] = useState(!!draftParam);

  const selectedBranch = allBranches.find((branch) => branch.id === branchId) ?? currentBranch;

  // Mở lại nháp: điền lại mã phiếu, chi nhánh, người nhận, ghi chú và dòng hàng.
  useEffect(() => {
    if (!draftParam) return;
    let cancelled = false;
    purchaseDraftService
      .list()
      .then((drafts) => {
        if (cancelled) return;
        const draft = drafts.find((entry) => entry.id === draftParam);
        if (!draft) return;
        draftIdRef.current = draft.id;
        setCode(draft.code.length === 11 ? draft.code : nextReceiptCode());
        setBranchId(draft.branchId);
        setReceiver(draft.receiverName);
        setNote(draft.note ?? '');
        draft.lines.forEach((line) => {
          if (line.imageBase64) {
            cacheProductImage(line.sku, line.imageMimeType ?? 'image/jpeg', line.imageBase64);
          }
        });
        setLines(draft.lines.map((line, index) => ({ ...line, key: `draft-${index}` })));
        setDraftState('saved');
      })
      .catch(() => {
        if (!cancelled) setDraftState('error');
      })
      .finally(() => {
        if (!cancelled) setDraftLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [draftParam]);

  // Tự lưu nháp sau khi ngừng nhập 800ms; nháp chỉ mất khi bấm Hủy hoặc lưu phiếu xong.
  useEffect(() => {
    if (
      editNote ||
      draftLoading ||
      finishedRef.current ||
      receipt ||
      submitting ||
      lines.length === 0
    ) {
      return;
    }
    const timer = setTimeout(() => {
      const id =
        draftIdRef.current ?? `pd-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      draftIdRef.current = id;
      setDraftState('saving');
      purchaseDraftService
        .save(id, { code, branchId, receiverName: receiver, note, lines })
        .then(() => setDraftState('saved'))
        .catch(() => setDraftState('error'));
    }, 800);
    return () => clearTimeout(timer);
  }, [branchId, code, draftLoading, editNote, lines, note, receipt, receiver, submitting]);

  // Mã sản phẩm gợi ý: lấy số lớn nhất trong kho và trong các dòng đang có,
  // để thêm 2 sản phẩm mới trong cùng phiếu không bị trùng mã.
  const nextSku = useMemo(() => {
    const skus = [...inventory.map((item) => item.sku), ...lines.map((line) => line.sku)];
    const max = skus.reduce((acc, sku) => {
      const match = /^SP-(\d+)$/.exec(sku);
      return match ? Math.max(acc, Number(match[1])) : acc;
    }, 0);
    return `SP-${String(max + 1).padStart(3, '0')}`;
  }, [inventory, lines]);

  const totalQuantity = lines.reduce((sum, line) => sum + line.quantity, 0);
  const totalAmount = lines.reduce(
    (sum, line) => sum + line.quantity * (Number(line.priceDigits) || 0),
    0
  );
  const canSave =
    !submitting &&
    lines.length > 0 &&
    lines.every(
      (line) =>
        line.quantity > 0 &&
        Number(line.priceDigits) > 0 &&
        validExpiryDate(line.expiryDate)
    );

  /** Lý do chưa lưu được phiếu: báo rõ thay vì để nút bấm không phản hồi. */
  const saveBlockReason = (): string | null => {
    if (submitting) return 'Đang lưu phiếu, vui lòng chờ.';
    if (lines.length === 0) return 'Phiếu chưa có mặt hàng nào.';
    if (lines.some((line) => line.quantity <= 0)) return 'Số lượng nhập phải lớn hơn 0.';
    if (lines.some((line) => !(Number(line.priceDigits) > 0))) {
      return 'Nhập giá nhập kho (lớn hơn 0) cho mọi mặt hàng.';
    }
    if (lines.some((line) => !validExpiryDate(line.expiryDate))) {
      return 'Ngày hết hạn phải là ngày hợp lệ từ hôm nay (YYYY-MM-DD).';
    }
    return null;
  };

  const selectBranch = (id: string) => {
    setBranchId(id);
    /* Đổi chi nhánh nhận = phiếu mới cho chi nhánh đó, tồn kho hiển thị theo chi nhánh mới */
    setLines([]);
    setBranchOpen(false);
    setSupplierPickerKey(null);
  };

  const updateLine = (key: string, patch: Partial<PurchaseLine>) => {
    setLines((prev) =>
      prev.map((line) => (line.key === key ? { ...line, ...patch } : line))
    );
  };

  const changeQuantity = (line: PurchaseLine, delta: number) => {
    const next = Math.min(MAX_QUANTITY, Math.max(1, line.quantity + delta));
    updateLine(line.key, { quantity: next });
  };

  const removeLine = (key: string) => {
    setLines((prev) => prev.filter((line) => line.key !== key));
    if (supplierPickerKey === key) setSupplierPickerKey(null);
  };

  const handlePick = (item: InventoryItem) => {
    const existing = lines.find((line) => line.sku === item.sku);
    if (existing) {
      updateLine(existing.key, { quantity: Math.min(MAX_QUANTITY, existing.quantity + 1) });
    } else {
      setLines((prev) => [...prev, lineFromItem(item, 1)]);
    }
    setPickerOpen(false);
  };

  const handleCreateNew = (name: string) => {
    setPendingName(name);
    setPickerOpen(false);
    setFormOpen(true);
  };

  const handleFormClose = () => {
    setFormOpen(false);
    setPendingName('');
    // Form mở từ màn chọn mặt hàng thì quay lại màn đó, không mở lại bộ chọn
    if (initialNewName && router.canGoBack()) {
      router.back();
      return;
    }
    setPickerOpen(true);
  };

  const handleAddNewProduct = (draft: NewProductDraft) => {
    if (draft.imageBase64) {
      cacheProductImage(draft.sku, draft.imageMimeType ?? 'image/jpeg', draft.imageBase64);
    }
    setLines((prev) => [
      ...prev,
      {
        key: nextLineKey(),
        sku: draft.sku,
        name: draft.name,
        unit: draft.unit,
        stock: 0,
        quantity: draft.quantity,
        priceDigits: String(draft.importPrice),
        supplier: draft.supplier,
        isNew: true,
        sellingPrice: draft.sellingPrice,
        category: draft.category,
        barcode: draft.barcode,
        capacityWeight: draft.capacityWeight,
        appearanceDescription: draft.appearanceDescription,
        imageBase64: draft.imageBase64,
        imageMimeType: draft.imageMimeType,
      },
    ]);
    setFormOpen(false);
    setPendingName('');
  };

  const saveReceipt = async () => {
    if (!canSave) return;
    setSubmitting(true);

    // Sửa phiếu đã lưu: gửi đúng các dòng đã có; backend điều chỉnh tồn kho
    // theo chênh lệch so với lần lưu trước (lần cập nhật cuối là đúng).
    if (editNote) {
      try {
        await updatePurchase(editNote.id, {
          receiverName: receiver,
          note: note.trim() || undefined,
          lines: lines.map((line) => ({
            itemId: line.itemId ?? '',
            quantity: line.quantity,
            importPrice: Number(line.priceDigits) || undefined,
          })),
        });
        if (router.canGoBack()) router.back();
        else router.replace('/');
      } catch {
        // Lỗi đã được ToastContext hiển thị
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // SKU đã có trong kho thì nhập vào sản phẩm cũ, không gửi như sản phẩm mới.
    const knownSkus = new Set(inventory.map((item) => item.sku));
    const newLines = lines.filter((line) => line.isNew && !knownSkus.has(line.sku));
    let savedCode = code;
    try {
      const purchaseInput = {
        code,
        branchId,
        receiverName: receiver,
        note: note.trim() || undefined,
        newProducts: newLines.map((line) => ({
          sku: line.sku,
          name: line.name,
          category: line.category ?? 'Khác',
          unit: line.unit,
          price: line.sellingPrice ?? Math.round((Number(line.priceDigits) || 0) * 1.6),
          barcode: line.barcode,
          capacityWeight: line.capacityWeight,
          appearanceDescription: line.appearanceDescription,
          imageBase64: line.imageBase64,
          imageMimeType: line.imageMimeType,
        })),
        lines: lines.map((line) => ({
          sku: line.sku,
          branchId,
          quantity: line.quantity,
          importPrice: Number(line.priceDigits) || 0,
          expiryDate: line.expiryDate?.trim() || undefined,
          supplier: line.supplier,
        })),
      };
      try {
        await submitPurchase(purchaseInput);
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== 'CODE_ALREADY_EXISTS') throw error;
        savedCode = nextReceiptCode();
        setCode(savedCode);
        await submitPurchase({ ...purchaseInput, code: savedCode });
      }

      // Lưu phiếu xong (hoàn tất) → bỏ nháp đã lưu của phiếu này.
      finishedRef.current = true;
      const savedDraftId = draftIdRef.current;
      draftIdRef.current = null;
      if (savedDraftId) {
        try {
          await purchaseDraftService.remove(savedDraftId);
        } catch {
          // Backend cũng xoá nháp theo mã phiếu khi lưu xong.
        }
      }

      setReceipt({
        code: savedCode,
        dateLabel: RECEIPT_DATE,
        branchName: selectedBranch.name,
        receiver,
        itemCount: lines.length,
        totalQty: totalQuantity,
        newCount: newLines.length,
        totalAmount,
        stocks: lines.map((line) => ({
          sku: line.sku,
          name: line.name,
          unit: line.unit,
          stockAfter: line.stock + line.quantity,
          delta: line.quantity,
          isNew: !!line.isNew,
        })),
      });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'CODE_ALREADY_EXISTS') {
        Alert.alert(
          'Mã phiếu vẫn bị trùng',
          'Không thể tạo mã phiếu mới tự động. Vui lòng thử lưu lại.'
        );
      }
      // Các lỗi khác đã được ToastContext hiển thị.
    } finally {
      setSubmitting(false);
    }
  };

  /** Bắt buộc xác nhận trước khi ghi phiếu nhập và cập nhật tồn kho. */
  const handleSave = () => {
    const blocked = saveBlockReason();
    if (blocked) {
      Alert.alert('Chưa lưu được phiếu', blocked);
      return;
    }
    const actionLabel = editNote ? 'Cập nhật phiếu nhập?' : 'Lưu phiếu nhập kho?';
    Alert.alert(
      actionLabel,
      `${lines.length} mặt hàng · ${totalQuantity} đơn vị\nTổng tiền ${formatCurrency(totalAmount)}\nTồn kho ${
        editNote ? 'sẽ điều chỉnh theo chênh lệch' : 'sẽ tăng ngay theo phiếu'
      }.`,
      [
        { text: 'Kiểm tra lại', style: 'cancel' },
        { text: editNote ? 'Cập nhật' : 'Lưu phiếu', onPress: () => void saveReceipt() },
      ]
    );
  };

  /** Rời khỏi phiếu nhập: đóng modal nếu được, không thì quay về trang chủ */
  const leavePurchase = () => {
    if (router.canDismiss()) {
      router.dismissAll();
      return;
    }
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace('/');
  };

  /** Hủy phiếu: xoá luôn nháp đã lưu rồi rời khỏi màn nhập hàng */
  const cancelDraft = () => {
    Alert.alert('Huỷ phiếu nhập?', 'Nháp phiếu nhập sẽ bị xoá khỏi danh sách đã lưu.', [
      { text: 'Giữ lại', style: 'cancel' },
      {
        text: 'Huỷ phiếu',
        style: 'destructive',
        onPress: () => {
          void discardDraftAndLeave();
        },
      },
    ]);
  };

  const discardDraftAndLeave = async () => {
    finishedRef.current = true;
    const savedDraftId = draftIdRef.current;
    draftIdRef.current = null;
    if (savedDraftId) {
      try {
        await purchaseDraftService.remove(savedDraftId);
      } catch {
        // Nháp có thể đã bị xoá ở nơi khác; vẫn rời khỏi phiếu.
      }
    }
    leavePurchase();
  };

  /** Quay lại màn chọn mặt hàng nếu có, không thì rời khỏi luồng nhập hàng */
  const goBack = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    leavePurchase();
  };

  const handleCreateAnother = () => {
    setCode(nextReceiptCode());
    setLines([]);
    setNote('');
    setReceipt(null);
  };

  if (receipt) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <PurchaseSuccessView
          receipt={receipt}
          onCreateAnother={handleCreateAnother}
          onGoHome={leavePurchase}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} activeOpacity={0.7} onPress={goBack}>
          <Ionicons name="chevron-back" size={20} color={Colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.headerText}>
          <Text style={styles.headerTitle}>{editNote ? 'Sửa phiếu nhập' : 'Nhập hàng'}</Text>
          <Text style={styles.headerSubtitle}>
            {editNote
              ? 'Điều chỉnh số lượng/giá — tồn kho theo chênh lệch'
              : 'Ghi nhận hàng đã nhận vào kho'}
          </Text>
        </View>
        <View style={styles.codePill}>
          <Text style={styles.codeText} numberOfLines={1} ellipsizeMode="middle">
            {code}
          </Text>
        </View>
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Thông tin phiếu nhập */}
        <Text style={styles.sectionTitle}>Thông tin phiếu nhập</Text>
        <View style={styles.card}>
          <View style={styles.fieldRow}>
            <View style={styles.fieldCol}>
              <Text style={styles.label}>Ngày nhập *</Text>
              <View style={styles.staticField}>
                <Text style={styles.fieldValue}>{RECEIPT_DATE}</Text>
                <Ionicons name="calendar-outline" size={18} color={Colors.primary} />
              </View>
            </View>

            <View style={styles.fieldCol}>
              <Text style={styles.label}>Chi nhánh nhận *</Text>
              {editNote ? (
                <View style={styles.staticField}>
                  <Text style={styles.fieldValue} numberOfLines={1}>
                    {selectedBranch.name}
                  </Text>
                  <Ionicons name="lock-closed-outline" size={16} color={Colors.textMuted} />
                </View>
              ) : (
                <TouchableOpacity
                  style={styles.staticField}
                  activeOpacity={0.75}
                  onPress={() => setBranchOpen((open) => !open)}
                >
                  <Text style={styles.fieldValue} numberOfLines={1}>
                    {selectedBranch.name}
                  </Text>
                  <Ionicons
                    name={branchOpen ? 'chevron-up' : 'chevron-down'}
                    size={16}
                    color={Colors.textSecondary}
                  />
                </TouchableOpacity>
              )}
            </View>
          </View>

          {branchOpen && (
            <View style={styles.optionList}>
              {allBranches.map((branch) => (
                <TouchableOpacity
                  key={branch.id}
                  style={styles.optionRow}
                  activeOpacity={0.75}
                  onPress={() => selectBranch(branch.id)}
                >
                  <Text
                    style={[
                      styles.optionText,
                      branch.id === branchId && styles.optionTextActive,
                    ]}
                  >
                    {branch.name}
                  </Text>
                  {branch.id === branchId && (
                    <Ionicons name="checkmark" size={16} color={Colors.primary} />
                  )}
                </TouchableOpacity>
              ))}
            </View>
          )}

          <Text style={[styles.label, styles.labelSpaced]}>Người nhận hàng</Text>
          <TextInput
            style={[styles.staticField, styles.textInput, styles.receiverField]}
            value={receiver}
            onChangeText={setReceiver}
            placeholder="Tên người nhận hàng"
            placeholderTextColor={Colors.textMuted}
          />
        </View>

        {/* Mặt hàng nhập */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>Mặt hàng nhập</Text>
          <Text style={styles.sectionMeta}>{lines.length} mặt hàng</Text>
        </View>

        {/* Sửa phiếu đã lưu: không thêm/bớt mặt hàng, chỉ sửa dòng đã có */}
        {!editNote && (
          <View style={styles.searchRow}>
            <TouchableOpacity
              style={styles.searchBox}
              activeOpacity={0.8}
              onPress={() => setPickerOpen(true)}
            >
              <Ionicons name="search-outline" size={18} color={Colors.textMuted} />
              <Text style={styles.searchPlaceholder}>Tìm hoặc chọn mặt hàng đã nhận</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.scanBtn}
              activeOpacity={0.85}
              onPress={() => setPickerOpen(true)}
            >
              <Ionicons name="scan-outline" size={20} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        )}

        {lines.length === 0 && (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIcon}>
              <Ionicons name="cube-outline" size={26} color={Colors.primary} />
            </View>
            <Text style={styles.emptyTitle}>Phiếu nhập đang trống</Text>
                    <Text style={styles.emptyDesc}>
              Chọn mặt hàng đã có trong kho hoặc tạo sản phẩm mới để bắt đầu nhập hàng.
            </Text>
            <TouchableOpacity
              style={styles.emptyBtn}
              activeOpacity={0.85}
              onPress={() => setPickerOpen(true)}
            >
              <Ionicons name="add" size={16} color="#FFFFFF" />
              <Text style={styles.emptyBtnText}>Chọn mặt hàng</Text>
            </TouchableOpacity>
          </View>
        )}

        {lines.map((line) => {
          const importPrice = Number(line.priceDigits) || 0;
          return (
            <View key={line.key} style={styles.lineCard}>
              <View style={styles.lineHeader}>
                <ItemThumb sku={line.sku} size={52} />
                <View style={styles.lineInfo}>
                  <View style={styles.lineNameRow}>
                    <Text style={styles.lineName} numberOfLines={1}>
                      {line.name}
                    </Text>
                    {line.isNew && (
                      <View style={styles.newBadge}>
                        <Text style={styles.newBadgeText}>Mới</Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.lineMeta}>
                    {line.sku} · {line.unit}
                  </Text>
                  <View style={styles.stockPill}>
                    <Text style={styles.stockText}>
                      Tồn kho: {line.stock} → {line.stock + line.quantity}
                    </Text>
                  </View>
                </View>
                {!editNote && (
                  <TouchableOpacity
                    style={styles.trashBtn}
                    activeOpacity={0.75}
                    onPress={() => removeLine(line.key)}
                  >
                    <Ionicons name="trash-outline" size={16} color="#DC2626" />
                  </TouchableOpacity>
                )}
              </View>

              <View style={styles.divider} />

              {!editNote && (
                <>
                  <Text style={styles.label}>Nhà cung cấp *</Text>
                  <TouchableOpacity
                    style={styles.supplierField}
                    activeOpacity={0.75}
                    onPress={() =>
                      setSupplierPickerKey((current) => (current === line.key ? null : line.key))
                    }
                  >
                    <Ionicons name="storefront-outline" size={16} color={Colors.primary} />
                    <Text style={styles.supplierText} numberOfLines={1}>
                      {line.supplier}
                    </Text>
                    <Ionicons
                      name={supplierPickerKey === line.key ? 'chevron-up' : 'chevron-down'}
                      size={16}
                      color={Colors.textSecondary}
                    />
                  </TouchableOpacity>

                  {supplierPickerKey === line.key && (
                    <View style={styles.optionList}>
                      {SUPPLIERS.map((supplier) => (
                        <TouchableOpacity
                          key={supplier}
                          style={styles.optionRow}
                          activeOpacity={0.75}
                          onPress={() => {
                            updateLine(line.key, { supplier });
                            setSupplierPickerKey(null);
                          }}
                        >
                          <Text
                            style={[
                              styles.optionText,
                              line.supplier === supplier && styles.optionTextActive,
                            ]}
                            numberOfLines={1}
                          >
                            {supplier}
                          </Text>
                          {line.supplier === supplier && (
                            <Ionicons name="checkmark" size={16} color={Colors.primary} />
                          )}
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}
                </>
              )}

              <View style={[styles.fieldRow, styles.lineFieldsRow]}>
                <View style={styles.fieldCol}>
                  <Text style={styles.label}>Số lượng nhập *</Text>
                  <View style={styles.stepper}>
                    <TouchableOpacity
                      style={styles.stepperBtn}
                      activeOpacity={0.7}
                      onPress={() => changeQuantity(line, -1)}
                    >
                      <Ionicons name="remove" size={18} color={Colors.primary} />
                    </TouchableOpacity>
                    <Text style={styles.stepperValue}>{line.quantity}</Text>
                    <TouchableOpacity
                      style={styles.stepperBtn}
                      activeOpacity={0.7}
                      onPress={() => changeQuantity(line, 1)}
                    >
                      <Ionicons name="add" size={18} color={Colors.primary} />
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={styles.fieldCol}>
                  <Text style={styles.label}>Giá nhập kho (đ) *</Text>
                  <View style={[styles.staticField, styles.priceField]}>
                    <TextInput
                      style={[styles.textInput, styles.priceInput]}
                      value={displayDigits(line.priceDigits)}
                      onChangeText={(text) =>
                        updateLine(line.key, { priceDigits: onlyDigits(text) })
                      }
                      editable
                      keyboardType="number-pad"
                      placeholder="0"
                      placeholderTextColor={Colors.textMuted}
                    />
                    <Text style={styles.priceSuffix}>đ / {line.unit}</Text>
                  </View>
                </View>
              </View>

              <View style={[styles.fieldCol, styles.expiryField]}>
                <Text style={styles.label}>Hạn sử dụng (YYYY-MM-DD)</Text>
                <View style={styles.staticField}>
                  <Ionicons name="calendar-outline" size={16} color={Colors.primary} />
                  <TextInput
                    style={[styles.textInput, styles.expiryInput]}
                    value={line.expiryDate ?? ''}
                    onChangeText={(value) =>
                      updateLine(line.key, { expiryDate: value.replace(/[^0-9-]/g, '').slice(0, 10) })
                    }
                    keyboardType="numbers-and-punctuation"
                    placeholder="2027-12-31 (không bắt buộc)"
                    placeholderTextColor={Colors.textMuted}
                    maxLength={10}
                  />
                </View>
                {!!line.expiryDate && !validExpiryDate(line.expiryDate) && (
                  <Text style={styles.expiryError}>Nhập ngày hợp lệ từ hôm nay theo định dạng YYYY-MM-DD.</Text>
                )}
              </View>

              <View style={styles.lineTotalRow}>
                <Text style={styles.lineTotalLabel}>Thành tiền</Text>
                <Text style={styles.lineTotalValue}>
                  {formatCurrency(line.quantity * importPrice)}
                </Text>
              </View>
            </View>
          );
        })}

        {/* Tổng kết phiếu nhập */}
        <Text style={styles.sectionTitle}>Tổng kết phiếu nhập</Text>
        <View style={styles.card}>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>Số mặt hàng</Text>
            <Text style={styles.summaryValue}>{lines.length} mặt hàng</Text>
          </View>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>Tổng số lượng nhập</Text>
            <Text style={styles.summaryValue}>{totalQuantity} đơn vị</Text>
          </View>
          <View style={styles.divider} />
          <View style={[styles.summaryRow, styles.summaryTotalRow]}>
            <Text style={styles.summaryTotalLabel}>Tổng hóa đơn nhập</Text>
            <Text style={styles.summaryTotalValue}>{formatCurrency(totalAmount)}</Text>
          </View>
        </View>

        <Text style={styles.sectionTitle}>Ghi chú</Text>
        <View style={styles.noteCard}>
          <TextInput
            style={[styles.textInput, styles.noteInput]}
            value={note}
            onChangeText={setNote}
            placeholder="Hàng giao sáng thứ Sáu, đã kiểm tra số lượng và hạn sử dụng khi nhận."
            placeholderTextColor={Colors.textMuted}
            multiline
            textAlignVertical="top"
          />
        </View>

        <View style={styles.infoBox}>
          <Ionicons name="information-circle-outline" size={20} color={Colors.primary} />
          <View style={styles.infoTextCol}>
            <Text style={styles.infoTitle}>
              {editNote ? 'Tồn kho điều chỉnh theo chênh lệch' : 'Tồn kho được cập nhật ngay'}
            </Text>
            <Text style={styles.infoDesc}>
              {editNote
                ? 'Chỉ phần chênh lệch so với lần lưu trước được cộng/trừ vào kho của chi nhánh.'
                : 'Số lượng nhập sẽ được cộng vào kho của chi nhánh sau khi bạn lưu phiếu.'}
            </Text>
          </View>
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <Text style={styles.draftHint} numberOfLines={1}>
          {editNote
            ? 'Sửa phiếu đã lưu · tồn kho điều chỉnh theo chênh lệch'
            : draftState === 'saving'
              ? 'Đang lưu nháp…'
              : draftState === 'saved'
                ? 'Nháp đã lưu · vẫn còn sau khi đăng xuất'
                : draftState === 'error'
                  ? 'Chưa lưu được nháp — kiểm tra kết nối'
                  : 'Phiếu tự lưu nháp khi bạn nhập'}
        </Text>
        <View style={styles.footerRow}>
          <TouchableOpacity
            style={styles.cancelBtn}
            activeOpacity={0.7}
            onPress={editNote ? leavePurchase : cancelDraft}
          >
            <Text style={styles.cancelText}>{editNote ? 'Đóng' : 'Hủy'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.saveBtn, !canSave && styles.saveBtnDisabled]}
            activeOpacity={0.85}
            onPress={handleSave}
          >
            <Text style={styles.saveText}>
              {editNote ? 'Cập nhật phiếu nhập' : 'Lưu phiếu nhập kho'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {pickerOpen && (
        <ItemPickerModal
          branchId={branchId}
          existingSkus={lines.map((line) => line.sku)}
          onClose={() => setPickerOpen(false)}
          onPick={handlePick}
          onCreateNew={handleCreateNew}
        />
      )}

      {formOpen && (
        <NewProductModal
          initialName={pendingName}
          initialBarcode={initialBarcode}
          nextSku={nextSku}
          onClose={handleFormClose}
          onSubmit={handleAddNewProduct}
        />
      )}
    </SafeAreaView>
  );
}

const ItemThumb: React.FC<{ sku: string; size?: number }> = ({ sku, size = 44 }) => {
  const source = useProductImage(sku);
  if (!source) {
    return (
      <View style={[styles.thumb, styles.thumbEmpty, { width: size, height: size }]}>
        <Ionicons name="cube-outline" size={20} color={Colors.textMuted} />
      </View>
    );
  }
  return (
    <Image
      source={source}
      style={[styles.thumb, { width: size, height: size }]}
      resizeMode="cover"
    />
  );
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
    minWidth: 0,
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
  codePill: {
    width: 112,
    flexShrink: 0,
    marginLeft: 8,
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: Colors.primaryLight,
  },
  codeText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primary,
    letterSpacing: 0.4,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginTop: 18,
    marginBottom: 10,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
  },
  sectionMeta: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginBottom: 12,
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.borderLight,
  },
  fieldRow: {
    flexDirection: 'row',
    gap: 10,
  },
  fieldCol: {
    flex: 1,
  },
  expiryField: {
    marginTop: 10,
  },
  expiryInput: {
    flex: 1,
  },
  expiryError: {
    marginTop: 4,
    fontSize: 11,
    color: '#B91C1C',
  },
  label: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.textSecondary,
    marginBottom: 6,
  },
  labelSpaced: {
    marginTop: 12,
  },
  staticField: {
    height: 44,
    borderRadius: 12,
    backgroundColor: '#F3F5F3',
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  fieldValue: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  textInput: {
    fontSize: 13,
    color: Colors.textPrimary,
    padding: 0,
  },
  receiverField: {
    fontWeight: '600',
    backgroundColor: Colors.primaryLight,
  },
  optionList: {
    marginTop: 8,
    borderRadius: 12,
    backgroundColor: Colors.background,
    paddingVertical: 4,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  optionText: {
    flex: 1,
    fontSize: 13,
    color: Colors.textPrimary,
  },
  optionTextActive: {
    fontWeight: '700',
    color: Colors.primary,
  },
  searchRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  searchBox: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchPlaceholder: {
    flex: 1,
    fontSize: 13,
    color: Colors.textMuted,
  },
  scanBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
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
    marginBottom: 12,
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
  emptyBtn: {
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
  emptyBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  lineCard: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    padding: 14,
    marginBottom: 12,
  },
  lineHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  thumb: {
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
  },
  thumbEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  lineInfo: {
    flex: 1,
  },
  lineNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  lineName: {
    flexShrink: 1,
    fontSize: 15,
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
  lineMeta: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  stockPill: {
    alignSelf: 'flex-start',
    backgroundColor: Colors.primaryLight,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    marginTop: 8,
  },
  stockText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primary,
  },
  trashBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: {
    height: 1,
    backgroundColor: Colors.borderLight,
    marginVertical: 12,
  },
  supplierField: {
    height: 44,
    borderRadius: 12,
    backgroundColor: Colors.background,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  supplierText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  lineFieldsRow: {
    marginTop: 12,
  },
  stepper: {
    height: 44,
    borderRadius: 12,
    backgroundColor: '#F3F5F3',
    flexDirection: 'row',
    alignItems: 'center',
  },
  stepperBtn: {
    width: 38,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperValue: {
    flex: 1,
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  priceField: {
    paddingRight: 10,
  },
  priceInput: {
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
  },
  priceSuffix: {
    fontSize: 11,
    color: Colors.textMuted,
  },
  lineTotalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  lineTotalLabel: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  lineTotalValue: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 5,
  },
  summaryLabel: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  summaryValue: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  summaryTotalRow: {
    paddingTop: 2,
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
  noteCard: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    padding: 12,
  },
  noteInput: {
    minHeight: 58,
    fontSize: 13,
    lineHeight: 19,
  },
  infoBox: {
    flexDirection: 'row',
    gap: 10,
    backgroundColor: Colors.primaryLight,
    borderRadius: 16,
    padding: 14,
    marginTop: 16,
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
  footer: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12,
    backgroundColor: Colors.surface,
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
  },
  draftHint: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginBottom: 8,
    textAlign: 'center',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  cancelBtn: {
    minWidth: 64,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  saveBtn: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnDisabled: {
    opacity: 0.45,
  },
  saveText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
