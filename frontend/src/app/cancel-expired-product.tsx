import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { Colors } from '../constants/Colors';
import { useProductImage } from '../hooks/useProductImage';
import { useApp } from '../context/AppContext';
import { inventoryService } from '../services/api/inventoryService';

/** Ảnh minh chứng kèm base64 để gửi lên server. */
type EvidenceImage = {
  uri: string;
  name: string;
  mimeType: string;
  dataBase64: string;
};

const extensionOf = (mimeType: string): string => {
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  return 'jpg';
};

export default function CancelExpiredProductScreen() {
  const {
    sku = '',
    branchId = '',
    draftId = '',
  } = useLocalSearchParams<{ sku: string; branchId: string; draftId?: string }>();
  const { inventory, allBranches, refreshAll } = useApp();
  const item = useMemo(
    () => inventory.find((row) => row.sku === sku && row.branchId === branchId),
    [inventory, sku, branchId]
  );
  const branchName = allBranches.find((branch) => branch.id === branchId)?.name ?? 'Chi nhánh';

  const [quantity, setQuantity] = useState('1');
  const [note, setNote] = useState('');
  const [images, setImages] = useState<EvidenceImage[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  /**
   * Mã nháp: sinh đúng một lần cho mỗi lần mở màn hình. Nếu sinh lại mỗi lần
   * render (Date.now/Math.random trong useMemo) thì cùng một phiếu có thể bị
   * lưu thành nhiều bản nháp khác nhau.
   */
  const [generatedDraftKey] = useState(
    () => `ed-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  );
  const draftKey = draftId || generatedDraftKey;

  // Mở từ danh sách nháp: điền lại số lượng và ghi chú đã lưu.
  useEffect(() => {
    if (!draftId) return;
    let active = true;
    void (async () => {
      try {
        const drafts = await inventoryService.getDisposalDrafts();
        const draft = drafts.find((row) => row.id === draftId);
        if (!active || !draft) return;
        setQuantity(String(draft.quantity));
        setNote(draft.note ?? '');
      } catch {
        // Không đọc được nháp: giữ form trống.
      }
    })();
    return () => {
      active = false;
    };
  }, [draftId]);

  const maxQuantity = item?.currentStock ?? 0;
  const numericQuantity = Number(quantity);
  const validQuantity =
    Number.isInteger(numericQuantity) && numericQuantity > 0 && numericQuantity <= maxQuantity;
  const canSubmit = !!item && validQuantity && images.length > 0 && !submitting;

  const addImages = (assets: ImagePicker.ImagePickerAsset[]) => {
    setImages((current) => [
      ...current,
      ...assets.slice(0, 5 - current.length).map((asset, index) => {
        const mimeType = asset.mimeType ?? 'image/jpeg';
        return {
          uri: asset.uri,
          mimeType,
          name: asset.fileName ?? `minh-chung-${Date.now()}-${index + 1}.${extensionOf(mimeType)}`,
          dataBase64: asset.base64 ?? '',
        };
      }),
    ]);
  };

  const takePhoto = async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Cần quyền camera', 'Cho phép ứng dụng dùng camera để chụp ảnh chứng minh.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 0.8,
      base64: true,
    });
    if (!result.canceled) addImages(result.assets);
  };

  const choosePhotos = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Cần quyền thư viện ảnh', 'Cho phép ứng dụng truy cập ảnh để đính kèm chứng minh.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: 5 - images.length,
      quality: 0.8,
      base64: true,
    });
    if (!result.canceled) addImages(result.assets);
  };

  const submit = async () => {
    setSubmitting(true);
    try {
      const res = await inventoryService.createExpiredDisposal({
        branchId,
        sku,
        quantity: numericQuantity,
        note: note.trim() || undefined,
        evidence: images.map((image) => ({
          fileName: image.name,
          mimeType: image.mimeType,
          dataBase64: image.dataBase64,
        })),
      });
      void inventoryService.removeDisposalDraft(draftKey).catch(() => undefined);
      await refreshAll();
      Alert.alert('Đã ghi nhận hủy hàng', res.message ?? `Đã tạo phiếu ${res.code}.`, [
        { text: 'Xong', onPress: () => router.back() },
      ]);
    } catch (error) {
      Alert.alert(
        'Chưa ghi nhận được',
        error instanceof Error ? error.message : 'Vui lòng kiểm tra kết nối và thử lại.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  /** Lưu nháp trên server: chỉ số lượng và ghi chú, ảnh phải thêm lại khi làm tiếp. */
  const persistDraft = async (): Promise<boolean> => {
    if (!item || !validQuantity) return false;
    try {
      await inventoryService.saveDisposalDraft(draftKey, {
        branchId,
        sku,
        quantity: numericQuantity,
        note: note.trim() || undefined,
      });
      return true;
    } catch {
      return false;
    }
  };

  const saveDraftManually = async () => {
    setSavingDraft(true);
    const saved = await persistDraft();
    setSavingDraft(false);
    if (!saved) {
      Alert.alert('Chưa lưu được nháp', 'Vui lòng kiểm tra kết nối và thử lại.');
      return;
    }
    Alert.alert('Đã lưu nháp hủy hàng', 'Mở "Nháp hủy hàng" ở màn Tồn kho để làm tiếp. Ảnh minh chứng cần thêm lại.', [
      { text: 'Xong', onPress: () => router.back() },
    ]);
  };

  /** Thoát giữa chừng: giữ lại số lượng đã nhập thành nháp. */
  const handleBack = async () => {
    if (!submitting && item && validQuantity) await persistDraft();
    router.back();
  };

  const confirm = () => {
    if (!item) return Alert.alert('Không tìm thấy sản phẩm', 'Vui lòng quay lại danh sách và thử lại.');
    if (!validQuantity) {
      return Alert.alert('Số lượng chưa hợp lệ', `Nhập số lượng từ 1 đến ${maxQuantity} ${item.unit}.`);
    }
    if (!images.length) return Alert.alert('Thiếu ảnh chứng minh', 'Vui lòng thêm ít nhất 1 ảnh trước khi xác nhận.');
    if (images.some((image) => !image.dataBase64)) {
      return Alert.alert('Chưa đọc được ảnh', 'Vui lòng xoá ảnh vừa thêm và chụp/chọn lại.');
    }
    Alert.alert(
      'Ghi nhận hủy hàng?',
      `${item.name} (${item.sku}) · ${branchName}\nHủy ${numericQuantity} ${item.unit}, còn lại ${maxQuantity - numericQuantity} ${item.unit}\n${images.length} ảnh minh chứng\nTồn kho sẽ trừ ngay và không thể hoàn tác.`,
      [
        { text: 'Kiểm tra lại', style: 'cancel' },
        { text: 'Hủy hàng', style: 'destructive', onPress: () => void submit() },
      ]
    );
  };

  const imageSource = useProductImage(item?.sku ?? '');

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={styles.safe} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <TouchableOpacity style={styles.backButton} onPress={() => void handleBack()} accessibilityLabel="Quay lại">
            <Ionicons name="chevron-back" size={20} color={Colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Hủy hàng hết hạn</Text>
        </View>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.description}>Ghi nhận số lượng và ảnh minh chứng cho hàng hết hạn.</Text>

          <View style={styles.productCard}>
            <Text style={styles.eyebrow}>SẢN PHẨM CẦN HỦY</Text>
            <View style={styles.productRow}>
              <View style={styles.thumb}>
                {imageSource ? <Image source={imageSource} style={styles.productImage} /> : <Ionicons name="cube-outline" size={24} color={Colors.textMuted} />}
              </View>
              <View style={styles.productInfo}>
                <Text style={styles.productName}>{item?.name ?? 'Không tìm thấy sản phẩm'}</Text>
                <Text style={styles.meta}>{item?.sku ?? sku} · {branchName}</Text>
                <Text style={styles.reason}>Lý do hủy: Hết hạn sử dụng</Text>
              </View>
            </View>
          </View>

          <View style={styles.sectionHeader}>
            <Text style={styles.label}>Số lượng hủy <Text style={styles.required}>*</Text></Text>
            <Text style={styles.stockHint}>Tồn {maxQuantity} {item?.unit ?? ''}</Text>
          </View>
          <View style={[styles.quantityBox, !!quantity && !validQuantity && styles.invalidBox]}>
            <TextInput
              value={quantity}
              onChangeText={(value) => setQuantity(value.replace(/[^0-9]/g, ''))}
              keyboardType="number-pad"
              style={styles.quantityInput}
              accessibilityLabel="Số lượng hủy"
            />
            <Text style={styles.unit}>{item?.unit ?? 'Đơn vị'}</Text>
          </View>
          <Text style={styles.helper}>
            Nhập số lượng cần hủy, tối đa {maxQuantity} {item?.unit ?? ''}. Hệ thống tự trừ hàng, không để âm tồn kho.
          </Text>

          <View style={styles.sectionHeader}>
            <Text style={styles.label}>Ảnh minh chứng <Text style={styles.required}>*</Text></Text>
            <Text style={styles.stockHint}>{images.length}/5 ảnh</Text>
          </View>
          <View style={styles.evidenceBox}>
            {images.length > 0 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.imageList}>
                {images.map((image, index) => (
                  <View key={`${image.uri}-${index}`} style={styles.imageWrap}>
                    <Image source={{ uri: image.uri }} style={styles.evidenceImage} />
                    <TouchableOpacity style={styles.removeImage} onPress={() => setImages((current) => current.filter((_, i) => i !== index))} accessibilityLabel="Xóa ảnh">
                      <Ionicons name="close" size={14} color="#FFFFFF" />
                    </TouchableOpacity>
                  </View>
                ))}
              </ScrollView>
            )}
            <Ionicons name="add" size={22} color={Colors.primary} />
            <Text style={styles.addTitle}>Thêm ảnh minh chứng</Text>
            <View style={styles.photoActions}>
              <TouchableOpacity style={styles.photoButton} onPress={() => void takePhoto()} disabled={images.length >= 5}>
                <Ionicons name="camera-outline" size={16} color={Colors.primary} />
                <Text style={styles.photoButtonText}>Chụp ảnh</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.photoButton} onPress={() => void choosePhotos()} disabled={images.length >= 5}>
                <Ionicons name="image-outline" size={16} color={Colors.primary} />
                <Text style={styles.photoButtonText}>Chọn ảnh</Text>
              </TouchableOpacity>
            </View>
          </View>
          <Text style={styles.helper}>Chụp rõ sản phẩm và hạn sử dụng. JPG, PNG, WebP · Tối đa 5 ảnh, 10 MB/ảnh.</Text>

          <Text style={[styles.label, styles.noteLabel]}>Ghi chú (không bắt buộc)</Text>
          <TextInput value={note} onChangeText={setNote} placeholder="Nhập ghi chú về tình trạng sản phẩm..." placeholderTextColor={Colors.textMuted} multiline style={styles.noteInput} />
          <View style={styles.warning}>
            <Ionicons name="information-circle-outline" size={16} color="#B8322A" />
            <Text style={styles.warningText}>Chỉ hủy số lượng hết hạn, không xóa sản phẩm khỏi danh mục.</Text>
          </View>
        </ScrollView>
        <View style={styles.footer}>
          <Text style={styles.footerHint}>
            {validQuantity
              ? `Còn lại sau khi hủy: ${maxQuantity - numericQuantity} ${item?.unit ?? ''}`
              : 'Cần ít nhất 1 ảnh minh chứng để xác nhận.'}
          </Text>
          <TouchableOpacity
            style={[styles.submitButton, !canSubmit && styles.submitDisabled]}
            onPress={confirm}
            disabled={!canSubmit}
          >
            <Text style={styles.submitText}>{submitting ? 'Đang ghi nhận…' : 'Xác nhận hủy hàng'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.draftButton}
            onPress={() => void saveDraftManually()}
            disabled={!validQuantity || submitting || savingDraft}
          >
            <Ionicons name="bookmark-outline" size={14} color="#26704F" />
            <Text style={styles.draftText}>{savingDraft ? 'Đang lưu nháp…' : 'Lưu nháp làm tiếp'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.cancelButton} onPress={() => void handleBack()} disabled={submitting}>
            <Text style={styles.cancelText}>Quay lại</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F4F7F4' },
  header: { height: 54, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, gap: 12 },
  backButton: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#183D32' },
  content: { paddingHorizontal: 16, paddingBottom: 20 },
  description: { color: '#718078', fontSize: 12, marginBottom: 14 },
  productCard: { padding: 14, borderRadius: 14, backgroundColor: '#FFFFFF', marginBottom: 18 },
  eyebrow: { fontSize: 9, letterSpacing: 0.5, color: '#728078', fontWeight: '700', marginBottom: 10 },
  productRow: { flexDirection: 'row', alignItems: 'center' },
  thumb: { width: 48, height: 48, borderRadius: 10, backgroundColor: '#F1F4F1', alignItems: 'center', justifyContent: 'center', marginRight: 12, overflow: 'hidden' },
  productImage: { width: '100%', height: '100%' },
  productInfo: { flex: 1 },
  productName: { color: '#183D32', fontSize: 14, fontWeight: '700' },
  meta: { color: '#718078', fontSize: 11, marginTop: 3 },
  reason: { color: '#B8322A', fontSize: 10, marginTop: 4 },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 7 },
  label: { fontSize: 12, fontWeight: '700', color: '#183D32' },
  required: { color: '#B8322A' },
  stockHint: { color: '#839087', fontSize: 10 },
  quantityBox: { height: 48, backgroundColor: '#FFFFFF', borderColor: '#DCE5DD', borderWidth: 1, borderRadius: 11, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12 },
  invalidBox: { borderColor: '#D94841' },
  quantityInput: { flex: 1, color: '#183D32', fontSize: 16, fontWeight: '700', padding: 0 },
  unit: { fontSize: 11, color: '#839087' },
  helper: { color: '#87938A', fontSize: 10, marginTop: 6, marginBottom: 18 },
  evidenceBox: { minHeight: 122, borderRadius: 13, borderWidth: 1, borderStyle: 'dashed', borderColor: '#BCD0C1', backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', padding: 10 },
  imageList: { gap: 8, paddingBottom: 10 },
  imageWrap: { position: 'relative' },
  evidenceImage: { width: 66, height: 62, borderRadius: 8 },
  removeImage: { position: 'absolute', top: -5, right: -5, width: 20, height: 20, borderRadius: 10, backgroundColor: '#B8322A', alignItems: 'center', justifyContent: 'center' },
  addTitle: { color: '#26704F', fontSize: 11, fontWeight: '700', marginTop: 3 },
  photoActions: { flexDirection: 'row', gap: 8, width: '100%', marginTop: 8 },
  photoButton: { flex: 1, height: 34, borderRadius: 9, backgroundColor: '#E8F0E8', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 5 },
  photoButtonText: { color: '#26704F', fontSize: 10, fontWeight: '700' },
  noteLabel: { marginBottom: 7 },
  noteInput: { minHeight: 66, backgroundColor: '#FFFFFF', borderColor: '#DCE5DD', borderWidth: 1, borderRadius: 11, padding: 11, textAlignVertical: 'top', fontSize: 11, color: '#183D32' },
  warning: { flexDirection: 'row', gap: 7, alignItems: 'center', backgroundColor: '#FFF0EE', borderRadius: 9, padding: 10, marginTop: 12 },
  warningText: { color: '#B8322A', fontSize: 10, flex: 1 },
  footer: { backgroundColor: '#FFFFFF', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 },
  footerHint: { color: '#87938A', fontSize: 9, textAlign: 'center', marginBottom: 7 },
  submitButton: { height: 42, borderRadius: 10, backgroundColor: '#20724F', alignItems: 'center', justifyContent: 'center' },
  submitDisabled: { backgroundColor: '#AEBBB2' },
  submitText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  draftButton: { height: 38, marginTop: 6, borderRadius: 10, borderWidth: 1, borderColor: '#BCD0C1', flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' },
  draftText: { color: '#26704F', fontSize: 11, fontWeight: '700' },
  cancelButton: { height: 36, alignItems: 'center', justifyContent: 'center' },
  cancelText: { color: '#26704F', fontSize: 11, fontWeight: '700' },
});
