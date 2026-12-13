import React, { useState } from 'react';
import {
  Alert,
  Image,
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
import * as ImagePicker from 'expo-image-picker';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../constants/Colors';
import { InventoryItem } from '../../types';
import { cacheProductImage, useProductImage } from '../../hooks/useProductImage';
import { formatCurrency } from '../../utils/format';
import { inventoryService } from '../../services/api/inventoryService';

interface ProductDetailsModalProps {
  item: InventoryItem;
  canEdit: boolean;
  readOnlyReason?: string;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

export const ProductDetailsModal: React.FC<ProductDetailsModalProps> = ({
  item,
  canEdit,
  readOnlyReason,
  onClose,
  onSaved,
}) => {
  const storedImage = useProductImage(item.sku);
  const [name, setName] = useState(item.name);
  const [category, setCategory] = useState(item.category);
  const [unit, setUnit] = useState(item.unit);
  const [barcode, setBarcode] = useState(item.barcode ?? '');
  const [capacityWeight, setCapacityWeight] = useState(item.capacityWeight ?? '');
  const [appearanceDescription, setAppearanceDescription] = useState(item.appearanceDescription ?? '');
  const [threshold, setThreshold] = useState(String(item.minThreshold));
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [photoMimeType, setPhotoMimeType] = useState('image/jpeg');
  const [saving, setSaving] = useState(false);

  const pickImage = async (camera: boolean) => {
    try {
      const permission = camera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          camera ? 'Cần quyền camera' : 'Cần quyền thư viện ảnh',
          camera ? 'Cho phép ứng dụng dùng camera để chụp ảnh sản phẩm.' : 'Cho phép ứng dụng truy cập ảnh để chọn ảnh sản phẩm.'
        );
        return;
      }
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [4, 3] as [number, number],
        quality: 0.5,
        base64: true,
      };
      const result = camera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset?.base64 || !asset.uri) {
        Alert.alert('Không đọc được ảnh', 'Vui lòng chọn hoặc chụp lại ảnh sản phẩm.');
        return;
      }
      setPhotoUri(asset.uri);
      setPhotoBase64(asset.base64);
      setPhotoMimeType(asset.mimeType ?? 'image/jpeg');
    } catch {
      Alert.alert('Không mở được ảnh', 'Vui lòng kiểm tra quyền truy cập và thử lại.');
    }
  };

  const save = async () => {
    const minThreshold = Number(threshold);
    if (!name.trim() || !category.trim() || !unit.trim()) {
      Alert.alert('Thiếu thông tin', 'Tên, danh mục và đơn vị sản phẩm là bắt buộc.');
      return;
    }
    if (!Number.isInteger(minThreshold) || minThreshold < 0) {
      Alert.alert('Ngưỡng tồn kho không hợp lệ', 'Nhập số nguyên từ 0 trở lên.');
      return;
    }
    setSaving(true);
    try {
      const result = await inventoryService.updateProductDetails(item.sku, {
        name: name.trim(),
        category: category.trim(),
        unit: unit.trim(),
        barcode: barcode.trim() || undefined,
        capacityWeight: capacityWeight.trim() || undefined,
        appearanceDescription: appearanceDescription.trim() || undefined,
        minThreshold,
        imageBase64: photoBase64 ?? undefined,
        imageMimeType: photoBase64 ? photoMimeType : undefined,
      });
      if (photoBase64) cacheProductImage(item.sku, photoMimeType, photoBase64);
      await onSaved();
      Alert.alert('Đã lưu', result.message ?? 'Thông tin sản phẩm đã được cập nhật.');
      onClose();
    } catch (error) {
      Alert.alert(
        'Không lưu được sản phẩm',
        error instanceof Error ? error.message : 'Vui lòng kiểm tra kết nối và thử lại.'
      );
    } finally {
      setSaving(false);
    }
  };

  const imageSource = photoUri ? { uri: photoUri } : storedImage;

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={styles.header}>
            <TouchableOpacity style={styles.closeButton} onPress={onClose} accessibilityLabel="Đóng chi tiết sản phẩm">
              <Ionicons name="chevron-back" size={22} color={Colors.textPrimary} />
            </TouchableOpacity>
            <View style={styles.headerText}>
              <Text style={styles.title}>Thông tin sản phẩm</Text>
              <Text style={styles.subtitle}>{item.sku}</Text>
            </View>
          </View>
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          >
            <View style={styles.photoSection}>
              <View style={styles.photoFrame}>
                {imageSource ? (
                  <Image source={imageSource} style={styles.photo} resizeMode="cover" />
                ) : (
                  <Ionicons name="cube-outline" size={36} color={Colors.textMuted} />
                )}
              </View>
              {canEdit && (
                <View style={styles.photoActions}>
                  <TouchableOpacity style={styles.photoButton} onPress={() => void pickImage(true)}>
                    <Ionicons name="camera-outline" size={17} color={Colors.primary} />
                    <Text style={styles.photoButtonText}>Chụp ảnh</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.photoButton} onPress={() => void pickImage(false)}>
                    <Ionicons name="image-outline" size={17} color={Colors.primary} />
                    <Text style={styles.photoButtonText}>Chọn ảnh</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            <View style={styles.summaryCard}>
              <Info label="Mã SKU" value={item.sku} />
              <Info label="Tồn tại chi nhánh này" value={`${item.currentStock} ${item.unit}`} />
              {item.price !== undefined && <Info label="Giá bán" value={formatCurrency(item.price)} />}
            </View>

            <Text style={styles.sectionTitle}>Thông tin danh mục dùng chung</Text>
            <Field label="Tên sản phẩm" value={name} editable={canEdit} onChangeText={setName} />
            <Field label="Danh mục" value={category} editable={canEdit} onChangeText={setCategory} />
            <Field label="Đơn vị" value={unit} editable={canEdit} onChangeText={setUnit} />
            <Field label="Mã vạch" value={barcode} editable={canEdit} onChangeText={setBarcode} keyboardType="default" />
            <Field label="Dung tích / khối lượng" value={capacityWeight} editable={canEdit} onChangeText={setCapacityWeight} />
            <Field
              label="Mô tả ngoại hình cơ bản"
              value={appearanceDescription}
              editable={canEdit}
              onChangeText={setAppearanceDescription}
              multiline
            />
            <Field label="Ngưỡng tồn tối thiểu" value={threshold} editable={canEdit} onChangeText={setThreshold} keyboardType="number-pad" />

          </ScrollView>
          {canEdit ? (
            <View style={styles.footer}>
              <TouchableOpacity style={[styles.saveButton, saving && styles.disabled]} onPress={() => void save()} disabled={saving}>
                <Text style={styles.saveText}>{saving ? 'Đang lưu…' : 'Lưu thay đổi'}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.footer}>
              <Text style={styles.permissionNote}>{readOnlyReason ?? 'Bạn chưa được cấp quyền chỉnh sửa sản phẩm.'}</Text>
            </View>
          )}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
};

const Info: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <View style={styles.infoRow}>
    <Text style={styles.infoLabel}>{label}</Text>
    <Text style={styles.infoValue}>{value}</Text>
  </View>
);

interface FieldProps {
  label: string;
  value: string;
  editable: boolean;
  onChangeText: (value: string) => void;
  keyboardType?: 'default' | 'number-pad';
  multiline?: boolean;
}

const Field: React.FC<FieldProps> = ({ label, value, editable, onChangeText, keyboardType = 'default', multiline }) => (
  <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <TextInput
      style={[styles.input, multiline && styles.multiline, !editable && styles.readOnly]}
      value={value}
      editable={editable}
      onChangeText={onChangeText}
      keyboardType={keyboardType}
      multiline={multiline}
      textAlignVertical={multiline ? 'top' : 'center'}
      selectTextOnFocus={editable}
    />
  </View>
);

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F7F9F7' },
  flex: { flex: 1 },
  header: { minHeight: 62, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderBottomColor: Colors.border },
  closeButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  headerText: { marginLeft: 8 },
  title: { fontSize: 18, fontWeight: '800', color: Colors.textPrimary },
  subtitle: { fontSize: 12, color: Colors.textSecondary, marginTop: 2 },
  content: { padding: 18, paddingBottom: 36 },
  photoSection: { alignItems: 'center', marginBottom: 16 },
  photoFrame: { width: 132, height: 112, borderRadius: 14, backgroundColor: '#EDF2EE', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderWidth: 1, borderColor: Colors.border },
  photo: { width: '100%', height: '100%' },
  photoActions: { flexDirection: 'row', gap: 10, marginTop: 10 },
  photoButton: { flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 9, backgroundColor: '#EAF2ED' },
  photoButtonText: { color: Colors.primary, fontWeight: '700', fontSize: 12 },
  summaryCard: { backgroundColor: '#FFFFFF', borderRadius: 12, paddingHorizontal: 14, marginBottom: 20, borderWidth: 1, borderColor: Colors.border },
  infoRow: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  infoLabel: { color: Colors.textSecondary, fontSize: 13 },
  infoValue: { color: Colors.textPrimary, fontWeight: '700', fontSize: 13 },
  sectionTitle: { color: Colors.textPrimary, fontSize: 14, fontWeight: '800', marginBottom: 12 },
  field: { marginBottom: 12 },
  label: { color: Colors.textSecondary, fontSize: 12, fontWeight: '700', marginBottom: 6 },
  input: { minHeight: 46, borderRadius: 10, borderWidth: 1, borderColor: Colors.border, backgroundColor: '#FFFFFF', paddingHorizontal: 12, color: Colors.textPrimary, fontSize: 14 },
  multiline: { minHeight: 88, paddingTop: 11 },
  readOnly: { backgroundColor: '#F0F2F0', color: Colors.textSecondary },
  footer: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 8, backgroundColor: '#FFFFFF', borderTopWidth: 1, borderTopColor: Colors.border },
  saveButton: { minHeight: 50, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primary },
  disabled: { opacity: 0.55 },
  saveText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
  permissionNote: { textAlign: 'center', color: Colors.textMuted, paddingVertical: 8 },
});
