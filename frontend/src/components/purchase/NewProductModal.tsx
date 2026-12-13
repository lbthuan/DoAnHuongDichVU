import React, { useMemo, useState } from 'react';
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
import {
  initialWindowMetrics,
  SafeAreaProvider,
  SafeAreaView,
} from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../constants/Colors';
import { formatCurrency } from '../../utils/format';

const CATEGORIES = ['Đồ uống', 'Sữa & trứng', 'Thực phẩm', 'Bánh kẹo', 'Gia vị', 'Hóa phẩm'];
const UNITS = ['chai', 'lon', 'hộp', 'gói', 'bộ'];
const SUPPLIERS = [
  'Công ty TNHH Nước giải khát Sài Gòn',
  'Nhà phân phối Vinamilk TP.HCM',
  'Công ty TNHH Thực phẩm Á Châu',
  'Nhà phân phối Unilever Việt Nam',
];

/** Biên lợi nhuận gộp dự kiến trên giá bán (mock): 40% */
const GROSS_MARGIN = 0.4;

const onlyDigits = (value: string): string => value.replace(/[^0-9]/g, '').slice(0, 12);

const displayDigits = (digits: string): string =>
  digits ? Number(digits).toLocaleString('vi-VN') : '';

export interface NewProductDraft {
  name: string;
  sku: string;
  barcode: string;
  imageBase64?: string;
  imageMimeType?: string;
  category: string;
  unit: string;
  capacityWeight?: string;
  appearanceDescription?: string;
  supplier: string;
  importPrice: number;
  sellingPrice: number;
  quantity: number;
}

interface NewProductModalProps {
  initialName: string;
  initialBarcode?: string;
  nextSku: string;
  onClose: () => void;
  onSubmit: (product: NewProductDraft) => void;
}

type OpenSelect = 'category' | 'unit' | 'supplier' | null;

export const NewProductModal: React.FC<NewProductModalProps> = ({
  initialName,
  initialBarcode = '',
  nextSku,
  onClose,
  onSubmit,
}) => {
  const [name, setName] = useState(initialName);
  const [barcode, setBarcode] = useState(initialBarcode);
  const [capacityWeight, setCapacityWeight] = useState('');
  const [appearanceDescription, setAppearanceDescription] = useState('');
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [unit, setUnit] = useState(UNITS[0]);
  const [units, setUnits] = useState(UNITS);
  const [addingUnit, setAddingUnit] = useState(false);
  const [unitInput, setUnitInput] = useState('');
  const [supplier, setSupplier] = useState(SUPPLIERS[0]);
  const [suppliers, setSuppliers] = useState(SUPPLIERS);
  const [supplierInput, setSupplierInput] = useState('');
  const [addingSupplier, setAddingSupplier] = useState(false);
  const [priceDigits, setPriceDigits] = useState('');
  const [quantityDigits, setQuantityDigits] = useState('1');
  const [openSelect, setOpenSelect] = useState<OpenSelect>(null);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [photoMimeType, setPhotoMimeType] = useState('image/jpeg');

  const importPrice = Number(priceDigits) || 0;
  const quantity = Number(quantityDigits) || 0;
  const sellingPrice = importPrice
    ? Math.round(importPrice / (1 - GROSS_MARGIN) / 1000) * 1000
    : 0;
  const grossProfit = Math.max(0, sellingPrice - importPrice);
  const marginPercent = sellingPrice ? (grossProfit / sellingPrice) * 100 : 0;
  const lineTotal = importPrice * quantity;

  const canSubmit = name.trim().length > 0 && importPrice > 0 && quantity > 0;

  const selectLabel = useMemo(
    () => ({ category, unit, supplier }),
    [category, unit, supplier]
  );

  const saveSupplier = () => {
    const value = supplierInput.trim();
    if (!value) {
      setAddingSupplier(false);
      return;
    }
    setSuppliers((prev) => [...prev, value]);
    setSupplier(value);
    setSupplierInput('');
    setAddingSupplier(false);
  };

  const saveUnit = () => {
    const value = unitInput.trim();
    if (!value) {
      Alert.alert('Chưa có đơn vị', 'Nhập tên đơn vị trước khi lưu.');
      return;
    }
    if (value.length > 20) {
      Alert.alert('Đơn vị quá dài', 'Tên đơn vị tối đa 20 ký tự.');
      return;
    }
    if (units.some((entry) => entry.toLocaleLowerCase() === value.toLocaleLowerCase())) {
      Alert.alert('Đơn vị đã tồn tại', 'Hãy chọn đơn vị có sẵn trong danh sách.');
      return;
    }
    setUnits((current) => [...current, value]);
    setUnit(value);
    setUnitInput('');
    setAddingUnit(false);
  };

  const takePhoto = async () => {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Cần quyền camera', 'Cho phép ứng dụng dùng camera để chụp ảnh sản phẩm.');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.5,
        base64: true,
      });
      if (!result.canceled) {
        const asset = result.assets[0];
        setPhotoUri(asset?.uri ?? null);
        setPhotoBase64(asset?.base64 ?? null);
        setPhotoMimeType('image/jpeg');
      }
    } catch {
      Alert.alert('Không mở được camera', 'Vui lòng kiểm tra quyền camera và thử lại.');
    }
  };

  const choosePhoto = async () => {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Cần quyền thư viện ảnh', 'Cho phép ứng dụng truy cập ảnh để chọn ảnh sản phẩm.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.5,
        base64: true,
      });
      if (!result.canceled) {
        const asset = result.assets[0];
        setPhotoUri(asset?.uri ?? null);
        setPhotoBase64(asset?.base64 ?? null);
        setPhotoMimeType('image/jpeg');
      }
    } catch {
      Alert.alert('Không mở được thư viện ảnh', 'Vui lòng thử lại.');
    }
  };

  const handleSubmit = () => {
    if (!canSubmit) return;
    if (photoUri && !photoBase64) {
      Alert.alert('Không đọc được ảnh', 'Vui lòng chụp hoặc chọn lại ảnh sản phẩm.');
      return;
    }
    onSubmit({
      name: name.trim(),
      sku: nextSku,
      barcode,
      imageBase64: photoBase64 ?? undefined,
      imageMimeType: photoBase64 ? photoMimeType : undefined,
      category,
      unit,
      capacityWeight: capacityWeight.trim() || undefined,
      appearanceDescription: appearanceDescription.trim() || undefined,
      supplier,
      importPrice,
      sellingPrice,
      quantity,
    });
  };

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
          <KeyboardAvoidingView
            style={styles.keyboardAvoiding}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          >
          <View style={styles.header}>
            <TouchableOpacity style={styles.backBtn} activeOpacity={0.7} onPress={onClose}>
              <Ionicons name="chevron-back" size={20} color={Colors.textPrimary} />
            </TouchableOpacity>
            <View style={styles.headerText}>
              <Text style={styles.headerTitle}>Thêm sản phẩm mới</Text>
              <Text style={styles.headerSubtitle}>Thêm vào danh mục và phiếu nhập</Text>
            </View>
            <View style={styles.codePill}>
              <Text style={styles.codeText}>{nextSku}</Text>
            </View>
          </View>

          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          >
            {/* Ảnh sản phẩm */}
            <Text style={styles.sectionTitle}>Ảnh sản phẩm</Text>
            <View style={styles.photoBox}>
              {photoUri ? (
                <Image source={{ uri: photoUri }} style={styles.photoPreview} resizeMode="cover" />
              ) : (
                <View style={styles.photoIcon}>
                  <Ionicons name="camera-outline" size={24} color={Colors.primary} />
                </View>
              )}
              <Text style={styles.photoTitle}>{photoUri ? 'Ảnh sản phẩm đã chọn' : 'Thêm ảnh sản phẩm'}</Text>
              <Text style={styles.photoDesc}>Chụp ảnh hoặc chọn ảnh từ thư viện</Text>
              <View style={styles.photoActions}>
                <TouchableOpacity
                  style={styles.photoPrimary}
                  activeOpacity={0.85}
                  onPress={() => void takePhoto()}
                >
                  <Ionicons name="camera" size={15} color="#FFFFFF" />
                  <Text style={styles.photoPrimaryText}>Chụp ảnh</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.photoSecondary}
                  activeOpacity={0.85}
                  onPress={() => void choosePhoto()}
                >
                  <Ionicons name="image-outline" size={15} color={Colors.textPrimary} />
                  <Text style={styles.photoSecondaryText}>Thư viện</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Thông tin sản phẩm */}
            <Text style={styles.sectionTitle}>Thông tin sản phẩm</Text>
            <View style={styles.card}>
              <Text style={styles.label}>Tên sản phẩm *</Text>
              <TextInput
                style={[styles.field, styles.fieldInput]}
                value={name}
                onChangeText={setName}
                placeholder="VD: Bánh su kem"
                placeholderTextColor={Colors.textMuted}
              />

              <View style={styles.fieldRow}>
                <View style={styles.fieldCol}>
                  <Text style={styles.label}>Mã vạch</Text>
                  <View style={styles.field}>
                    <TextInput
                      style={styles.flexInput}
                      value={barcode}
                      onChangeText={setBarcode}
                      placeholder="893 600 123 4567"
                      placeholderTextColor={Colors.textMuted}
                    />
                    <Ionicons name="scan-outline" size={18} color={Colors.textSecondary} />
                  </View>
                </View>
                <View style={styles.fieldColSmall}>
                  <Text style={styles.label}>Mã sản phẩm</Text>
                  <View style={[styles.field, styles.fieldReadonly]}>
                    <Text style={styles.readonlyText}>{nextSku}</Text>
                  </View>
                </View>
              </View>

              <Text style={[styles.label, styles.labelSpaced]}>Dung tích / khối lượng</Text>
              <TextInput
                style={[styles.field, styles.fieldInput]}
                value={capacityWeight}
                onChangeText={setCapacityWeight}
                placeholder="Ví dụ: 500 ml, 1 kg"
                placeholderTextColor={Colors.textMuted}
                maxLength={80}
              />

              <Text style={[styles.label, styles.labelSpaced]}>Mô tả ngoại hình cơ bản</Text>
              <TextInput
                style={[styles.field, styles.fieldInput, styles.multilineField]}
                value={appearanceDescription}
                onChangeText={setAppearanceDescription}
                placeholder="Ví dụ: chai nhựa trong, nắp màu xanh"
                placeholderTextColor={Colors.textMuted}
                multiline
                maxLength={300}
                textAlignVertical="top"
              />

              <View style={styles.fieldRow}>
                <View style={styles.fieldCol}>
                  <Text style={styles.label}>Danh mục *</Text>
                  <TouchableOpacity
                    style={styles.field}
                    activeOpacity={0.75}
                    onPress={() =>
                      setOpenSelect((current) => (current === 'category' ? null : 'category'))
                    }
                  >
                    <Text style={styles.fieldText}>{selectLabel.category}</Text>
                    <Ionicons
                      name={openSelect === 'category' ? 'chevron-up' : 'chevron-down'}
                      size={16}
                      color={Colors.textSecondary}
                    />
                  </TouchableOpacity>
                </View>
                <View style={styles.fieldCol}>
                  <Text style={styles.label}>Đơn vị *</Text>
                  <TouchableOpacity
                    style={styles.field}
                    activeOpacity={0.75}
                    onPress={() =>
                      setOpenSelect((current) => (current === 'unit' ? null : 'unit'))
                    }
                  >
                    <Text style={styles.fieldText}>{selectLabel.unit}</Text>
                    <Ionicons
                      name={openSelect === 'unit' ? 'chevron-up' : 'chevron-down'}
                      size={16}
                      color={Colors.textSecondary}
                    />
                  </TouchableOpacity>
                </View>
              </View>

              {openSelect === 'category' && (
                <OptionList
                  options={CATEGORIES}
                  selected={category}
                  onSelect={(value) => {
                    setCategory(value);
                    setOpenSelect(null);
                  }}
                />
              )}
              {openSelect === 'unit' && (
                <OptionList
                  options={units}
                  selected={unit}
                  onSelect={(value) => {
                    setUnit(value);
                    setOpenSelect(null);
                  }}
                />
              )}
              {addingUnit ? (
                <View style={styles.supplierInputRow}>
                  <TextInput
                    style={[styles.field, styles.flexInput, styles.fieldInput]}
                    value={unitInput}
                    onChangeText={setUnitInput}
                    placeholder="Ví dụ: thùng, kg, cuộn"
                    placeholderTextColor={Colors.textMuted}
                    maxLength={20}
                    returnKeyType="done"
                    onSubmitEditing={saveUnit}
                  />
                  <TouchableOpacity
                    style={styles.supplierSaveBtn}
                    activeOpacity={0.85}
                    onPress={saveUnit}
                  >
                    <Text style={styles.supplierSaveText}>Lưu</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={() => {
                    setOpenSelect(null);
                    setAddingUnit(true);
                  }}
                  style={styles.addSupplierLink}
                >
                  <Ionicons name="add" size={14} color={Colors.primary} />
                  <Text style={styles.addSupplierText}>Thêm đơn vị mới</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Nhà cung cấp và giá */}
            <Text style={styles.sectionTitle}>Nhà cung cấp và giá</Text>
            <View style={styles.card}>
              <Text style={styles.label}>Nhà cung cấp *</Text>
              <TouchableOpacity
                style={styles.field}
                activeOpacity={0.75}
                onPress={() =>
                  setOpenSelect((current) => (current === 'supplier' ? null : 'supplier'))
                }
              >
                <Text style={styles.fieldText} numberOfLines={1}>
                  {supplier}
                </Text>
                <Ionicons
                  name={openSelect === 'supplier' ? 'chevron-up' : 'chevron-down'}
                  size={16}
                  color={Colors.textSecondary}
                />
              </TouchableOpacity>

              {openSelect === 'supplier' && (
                <OptionList
                  options={suppliers}
                  selected={supplier}
                  onSelect={(value) => {
                    setSupplier(value);
                    setOpenSelect(null);
                  }}
                />
              )}

              {addingSupplier ? (
                <View style={styles.supplierInputRow}>
                  <TextInput
                    style={[styles.field, styles.flexInput, styles.fieldInput]}
                    value={supplierInput}
                    onChangeText={setSupplierInput}
                    placeholder="Tên nhà cung cấp mới"
                    placeholderTextColor={Colors.textMuted}
                  />
                  <TouchableOpacity
                    style={styles.supplierSaveBtn}
                    activeOpacity={0.85}
                    onPress={saveSupplier}
                  >
                    <Text style={styles.supplierSaveText}>Lưu</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={() => setAddingSupplier(true)}
                  style={styles.addSupplierLink}
                >
                  <Ionicons name="add" size={14} color={Colors.primary} />
                  <Text style={styles.addSupplierText}>Thêm nhà cung cấp mới</Text>
                </TouchableOpacity>
              )}

              <Text style={[styles.label, styles.labelSpaced]}>Giá nhập kho (đ) *</Text>
              <TextInput
                style={[styles.field, styles.fieldInput]}
                value={displayDigits(priceDigits)}
                onChangeText={(text) => setPriceDigits(onlyDigits(text))}
                placeholder="0"
                placeholderTextColor={Colors.textMuted}
                keyboardType="number-pad"
              />

              <View style={styles.profitRow}>
                <Text style={styles.profitLabel}>Lãi gộp dự kiến</Text>
                <Text style={styles.profitValue}>
                  {formatCurrency(grossProfit)} ·{' '}
                  {marginPercent.toFixed(1).replace('.', ',')}%
                </Text>
              </View>
            </View>

            {/* Số lượng nhập lần này */}
            <Text style={styles.sectionTitle}>Số lượng nhập lần này</Text>
            <View style={styles.card}>
              <View style={styles.fieldRow}>
                <View style={styles.fieldCol}>
                  <Text style={styles.label}>Số lượng nhập *</Text>
                  <TextInput
                    style={[styles.field, styles.fieldInput]}
                    value={quantityDigits}
                    onChangeText={(text) => setQuantityDigits(onlyDigits(text).slice(0, 4))}
                    placeholder="0"
                    placeholderTextColor={Colors.textMuted}
                    keyboardType="number-pad"
                  />
                </View>
                <View style={styles.fieldCol}>
                  <Text style={styles.label}>Thành tiền</Text>
                  <View style={[styles.field, styles.fieldReadonly]}>
                    <Text style={styles.totalText}>{formatCurrency(lineTotal)}</Text>
                  </View>
                </View>
              </View>

              <View style={styles.infoBox}>
                <Ionicons name="information-circle-outline" size={18} color={Colors.primary} />
                <Text style={styles.infoText}>
                  Sản phẩm mới sẽ được thêm vào danh mục và hiển thị ở tất cả chi nhánh.
                </Text>
              </View>
            </View>
          </ScrollView>

          <View style={styles.footer}>
            <TouchableOpacity
              style={styles.cancelBtn}
              activeOpacity={0.7}
              onPress={onClose}
            >
              <Text style={styles.cancelText}>Hủy</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.submitBtn, !canSubmit && styles.submitBtnDisabled]}
              activeOpacity={0.85}
              disabled={!canSubmit}
              onPress={handleSubmit}
            >
              <Text style={styles.submitText}>Thêm vào phiếu nhập</Text>
            </TouchableOpacity>
          </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
};

const OptionList: React.FC<{
  options: string[];
  selected: string;
  onSelect: (value: string) => void;
}> = ({ options, selected, onSelect }) => (
  <View style={styles.optionList}>
    {options.map((option) => (
      <TouchableOpacity
        key={option}
        style={styles.optionRow}
        activeOpacity={0.75}
        onPress={() => onSelect(option)}
      >
        <Text style={[styles.optionText, option === selected && styles.optionTextActive]}>
          {option}
        </Text>
        {option === selected && <Ionicons name="checkmark" size={16} color={Colors.primary} />}
      </TouchableOpacity>
    ))}
  </View>
);

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  keyboardAvoiding: {
    flex: 1,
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
    marginLeft: 12,
  },
  headerTitle: {
    fontSize: 22,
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
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: Colors.primaryLight,
  },
  codeText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primary,
  },
  content: {
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginTop: 16,
    marginBottom: 10,
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: Colors.borderLight,
    padding: 14,
  },
  photoBox: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: Colors.primaryBorder,
    borderRadius: 18,
    backgroundColor: Colors.primaryLight,
    paddingVertical: 18,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  photoIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: Colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoPreview: {
    width: 144,
    height: 96,
    borderRadius: 12,
    backgroundColor: Colors.surface,
  },
  photoTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginTop: 10,
  },
  photoDesc: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 3,
  },
  photoActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  photoPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    borderRadius: 10,
    backgroundColor: Colors.primary,
    paddingHorizontal: 12,
  },
  photoPrimaryText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  photoSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    borderRadius: 10,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
  },
  photoSecondaryText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textPrimary,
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
  field: {
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: '#F3F5F3',
    paddingHorizontal: 12,
    paddingVertical: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  fieldInput: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  multilineField: {
    minHeight: 76,
    paddingTop: 10,
    paddingBottom: 10,
    textAlignVertical: 'top',
  },
  fieldReadonly: {
    justifyContent: 'flex-start',
  },
  readonlyText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  flexInput: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
    padding: 0,
  },
  fieldText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  fieldRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  fieldCol: {
    flex: 1,
  },
  fieldColSmall: {
    width: 104,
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
  supplierInputRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  supplierSaveBtn: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  supplierSaveText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  addSupplierLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 10,
  },
  addSupplierText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primary,
  },
  profitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.primaryLight,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 12,
  },
  profitLabel: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  profitValue: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primary,
  },
  totalText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primary,
  },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: Colors.primaryLight,
    borderRadius: 12,
    padding: 12,
    marginTop: 12,
  },
  infoText: {
    flex: 1,
    fontSize: 11,
    color: Colors.textSecondary,
    lineHeight: 16,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    backgroundColor: Colors.surface,
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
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
  submitBtn: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnDisabled: {
    opacity: 0.45,
  },
  submitText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
