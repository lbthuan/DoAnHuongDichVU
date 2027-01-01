import React, { useMemo, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../constants/Colors';
import { useApp } from '../context/AppContext';
import { useToast } from '../context/ToastContext';
import { FormField } from '../components/staff/FormField';
import { PermissionToggleRow } from '../components/staff/PermissionToggleRow';
import {
  STAFF_PERMISSIONS,
  STAFF_ROLE_LABEL,
  STAFF_ROLE_OPTIONS,
  STAFF_ROLE_PRESETS,
} from '../constants/staffPermissions';
import { StaffPermissionKey, StaffPermissions, StaffRoleKey } from '../types';

export default function AddStaffScreen() {
  const { allBranches, currentBranch, addStaff, isAdmin } = useApp();
  const { showError } = useToast();
  const availableRoles = STAFF_ROLE_OPTIONS.filter((option) => isAdmin || option.key !== 'MANAGER');

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [citizenId, setCitizenId] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [branchId, setBranchId] = useState(currentBranch.id);
  const [branchIds, setBranchIds] = useState<string[]>([currentBranch.id]);
  const [branchPickerVisible, setBranchPickerVisible] = useState(false);
  const [role, setRole] = useState<StaffRoleKey>('STAFF');
  const [permissions, setPermissions] = useState<StaffPermissions>(STAFF_ROLE_PRESETS.STAFF);
  const [submitting, setSubmitting] = useState(false);

  const selectedBranch = useMemo(
    () => allBranches.find((branch) => branch.id === branchId) ?? currentBranch,
    [allBranches, branchId, currentBranch]
  );
  const selectedBranchNames = allBranches
    .filter((branch) => branchIds.includes(branch.id))
    .map((branch) => branch.name);

  const canSubmit =
    !submitting &&
    name.trim().length > 0 &&
    /^\d{12}$/.test(citizenId.trim()) &&
    email.trim().length > 0 &&
    (password.trim().length === 0 || password.trim().length >= 6);

  const handleRoleChange = (nextRole: StaffRoleKey) => {
    setRole(nextRole);
    setPermissions(STAFF_ROLE_PRESETS[nextRole]);
  };

  const togglePermission = (key: StaffPermissionKey) => {
    setPermissions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const submitStaff = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await addStaff({
        branchId,
        branchIds,
        name: name.trim(),
        phone: phone.trim(),
        citizenId: citizenId.trim(),
        email: email.trim(),
        password,
        role: STAFF_ROLE_LABEL[role],
        permissions,
        isCashier: true,
      });
      // Mở trực tiếp bằng link thì không có màn trước — quay về danh sách
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/staff' as any);
      }
    } catch {
      // Lỗi đã được ToastContext hiển thị
    } finally {
      setSubmitting(false);
    }
  };

  /** Bắt buộc xác nhận: tạo tài khoản đăng nhập ngay cho nhân viên. */
  const handleSubmit = () => {
    if (!canSubmit) return;
    const branchName = allBranches.find((branch) => branch.id === branchId)?.name ?? 'chi nhánh đang chọn';
    Alert.alert(
      'Tạo tài khoản nhân viên?',
      `${name.trim()} · ${email.trim()}\nVai trò ${STAFF_ROLE_LABEL[role]} · ${branchName}\nTài khoản đăng nhập được tạo ngay.`,
      [
        { text: 'Kiểm tra lại', style: 'cancel' },
        { text: 'Tạo', onPress: () => void submitStaff() },
      ]
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <View style={styles.topBarText}>
          <Text style={styles.topBarTitle}>Thêm nhân viên</Text>
          <Text style={styles.topBarSubtitle}>Mọi nhân viên đều có tài khoản đăng nhập ứng dụng</Text>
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
          {/* Thông tin nhân viên */}
          <Text style={[styles.sectionTitle, styles.sectionTitleFirst]}>Thông tin nhân viên</Text>

          <View style={styles.card}>
            <FormField
              label="Họ và tên"
              required
              value={name}
              onChangeText={setName}
              placeholder="VD: Võ Thanh Hà"
              autoCapitalize="words"
            />
            <FormField
              label="Số điện thoại"
              value={phone}
              onChangeText={setPhone}
              placeholder="090 123 4567"
              keyboardType="phone-pad"
            />
            <FormField
              label="Căn cước công dân"
              required
              value={citizenId}
              onChangeText={setCitizenId}
              placeholder="Số CCCD / định danh"
              keyboardType="number-pad"
              maxLength={12}
              hint="Nhập đúng 12 chữ số CCCD."
            />
            <FormField
              label="Email đăng nhập"
              required
              value={email}
              onChangeText={setEmail}
              placeholder="nhanvien@cuahang.vn"
              keyboardType="email-address"
              autoCapitalize="none"
              hint="Mọi nhân viên đăng nhập ứng dụng bằng email này."
            />
            <FormField
              label="Mật khẩu đăng nhập"
              value={password}
              onChangeText={setPassword}
              placeholder="Để trống để hệ thống tạo mật khẩu tạm"
              isPassword
              autoCapitalize="none"
              hint="Nếu nhập mật khẩu, email tài khoản sẽ gửi mật khẩu này. Nếu để trống, hệ thống tự tạo mật khẩu tạm an toàn."
            />

            <View>
              <Text style={styles.fieldLabel}>Chi nhánh chính</Text>
              <TouchableOpacity
                style={styles.selectBox}
                activeOpacity={0.8}
                onPress={() => setBranchPickerVisible(true)}
              >
                <Text style={styles.selectText}>{selectedBranch.name}</Text>
                <Ionicons name="chevron-down" size={18} color={Colors.textSecondary} />
              </TouchableOpacity>
              <Text style={styles.branchSummary}>
                Làm việc tại: {selectedBranchNames.join(', ') || 'Chưa chọn'}
              </Text>
            </View>
          </View>

          {/* Vai trò */}
          <Text style={styles.sectionTitle}>Vai trò</Text>
          <Text style={styles.sectionCaption}>Chọn vai trò phù hợp với công việc</Text>

          <View style={styles.roleRow}>
            {availableRoles.map((option) => {
              const isActive = option.key === role;
              return (
                <TouchableOpacity
                  key={option.key}
                  style={[styles.roleBtn, isActive && styles.roleBtnActive]}
                  activeOpacity={0.85}
                  onPress={() => handleRoleChange(option.key)}
                >
                  <Text style={[styles.roleText, isActive && styles.roleTextActive]}>
                    {option.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Quyền truy cập */}
          <View style={styles.permissionHeader}>
            <Text style={styles.sectionTitle}>Quyền truy cập</Text>
            <TouchableOpacity activeOpacity={0.7} style={styles.permissionHeaderLink}>
              <Text style={styles.customizeText}>Tùy chỉnh</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.card}>
            {STAFF_PERMISSIONS.map((permission, index) => (
              <View
                key={permission.key}
                style={index > 0 ? styles.permissionDivider : undefined}
              >
                <PermissionToggleRow
                  title={permission.title}
                  description={permission.description}
                  value={permissions[permission.key]}
                  disabled={
                    permission.locked ||
                    !isAdmin ||
                    ((permission.key === 'pricing' || permission.key === 'staff') &&
                      role !== 'MANAGER')
                  }
                  onDisabledPress={() =>
                    showError(
                      undefined,
                      permission.locked
                        ? `“${permission.title}” luôn bật cho mọi tài khoản.`
                        : permission.key === 'pricing' && role !== 'MANAGER'
                          ? 'Chỉ Quản lý mới có thể được Admin cấp quyền chỉnh giá.'
                          : 'Chỉ Admin được thay đổi phân quyền nhân viên.'
                    )
                  }
                  onValueChange={() => togglePermission(permission.key)}
                />
              </View>
            ))}
          </View>

          {/* Ghi chú gửi email */}
          <View style={styles.banner}>
            <View style={styles.bannerIcon}>
              <Ionicons name="mail-outline" size={16} color={Colors.primary} />
            </View>
            <View style={styles.bannerText}>
              <Text style={styles.bannerTitle}>Tài khoản đăng nhập</Text>
              <Text style={styles.bannerDescription}>
                Thông tin đăng nhập và mật khẩu tạm sẽ được gửi tới email đã nhập sau khi tạo tài khoản.
              </Text>
            </View>
          </View>
        </ScrollView>

        <View style={styles.footer}>
          <TouchableOpacity
            style={[styles.submitBtn, !canSubmit && styles.submitBtnDisabled]}
            activeOpacity={0.85}
            disabled={!canSubmit}
            onPress={handleSubmit}
          >
            <Ionicons name="add" size={20} color="#FFFFFF" />
            <Text style={styles.submitText}>Tạo tài khoản nhân viên</Text>
          </TouchableOpacity>
          <Text style={styles.footerNote} numberOfLines={1}>
            Thông tin đăng nhập gửi tới {email.trim() || 'email nhân viên'}
          </Text>
        </View>
      </KeyboardAvoidingView>

      {/* Chọn chi nhánh */}
      <Modal visible={branchPickerVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setBranchPickerVisible(false)}
            accessibilityLabel="Đóng danh sách chi nhánh"
          />
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Chọn chi nhánh làm việc</Text>
            <Text style={styles.branchModalHint}>
              {isAdmin
                ? 'Chọn một hoặc nhiều chi nhánh. Chọn biểu tượng ghim để đặt chi nhánh chính.'
                : 'Chọn chi nhánh làm việc cho nhân viên.'}
            </Text>
            {allBranches.map((branch) => {
              const isSelected = branchIds.includes(branch.id);
              const isPrimary = branch.id === branchId;
              const chooseBranch = () => {
                if (!isAdmin) {
                  setBranchId(branch.id);
                  setBranchIds([branch.id]);
                  return;
                }
                setBranchIds((prev) =>
                  prev.includes(branch.id) && branch.id !== branchId
                    ? prev.length > 1
                      ? prev.filter((id) => id !== branch.id)
                      : prev
                    : prev.includes(branch.id)
                      ? prev
                      : [...prev, branch.id]
                );
              };
              return (
                <View
                  key={branch.id}
                  style={[styles.branchOption, isSelected && styles.branchOptionActive]}
                >
                  <TouchableOpacity
                    style={styles.branchSelect}
                    onPress={chooseBranch}
                  >
                    <Ionicons
                      name={isAdmin ? (isSelected ? 'checkbox' : 'square-outline') : (isSelected ? 'radio-button-on' : 'radio-button-off')}
                      size={20}
                      color={isSelected ? Colors.primary : Colors.textMuted}
                    />
                    <Text
                      style={[styles.branchText, styles.branchOptionName, isSelected && styles.branchTextActive]}
                    >
                      {branch.name}
                    </Text>
                  </TouchableOpacity>
                  {isAdmin && (
                    <TouchableOpacity
                      disabled={!isSelected}
                      onPress={() => setBranchId(branch.id)}
                      hitSlop={8}
                      accessibilityLabel={`Đặt ${branch.name} làm chi nhánh chính`}
                    >
                      <Ionicons
                        name={isPrimary ? 'pin' : 'pin-outline'}
                        size={18}
                        color={isPrimary ? Colors.primary : isSelected ? Colors.textSecondary : Colors.border}
                      />
                    </TouchableOpacity>
                  )}
                </View>
              );
            })}
            <TouchableOpacity
              style={styles.branchDoneButton}
              activeOpacity={0.85}
              onPress={() => setBranchPickerVisible(false)}
            >
              <Text style={styles.branchDoneText}>Xong</Text>
            </TouchableOpacity>
          </View>
        </View>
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
  sectionCaption: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: -6,
    marginBottom: 10,
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 16,
    gap: 14,
  },
  fieldLabel: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginBottom: 6,
  },
  selectBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    backgroundColor: '#F6F7F5',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E9ECE6',
    paddingHorizontal: 12,
  },
  selectText: {
    fontSize: 14,
    color: Colors.textPrimary,
  },
  branchSummary: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 6,
  },
  roleRow: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: Colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 4,
    marginBottom: 18,
  },
  roleBtn: {
    flex: 1,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
  },
  roleBtnActive: {
    backgroundColor: Colors.primary,
  },
  roleText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  roleTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  permissionHeader: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
  },
  permissionHeaderLink: {
    paddingBottom: 12,
  },
  customizeText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.primary,
  },
  permissionDivider: {
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#F1F7F3',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DDEBE1',
    padding: 12,
    marginTop: 16,
  },
  bannerIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#E1F0E6',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  bannerText: {
    flex: 1,
  },
  bannerTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  bannerDescription: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 3,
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
    padding: 24,
  },
  modalContent: {
    width: '100%',
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 20,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginBottom: 14,
  },
  branchOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderRadius: 10,
    marginBottom: 6,
  },
  branchModalHint: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginBottom: 12,
  },
  branchOptionName: {
    flex: 1,
  },
  branchSelect: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  branchDoneButton: {
    alignItems: 'center',
    paddingVertical: 11,
    marginTop: 6,
    borderRadius: 10,
    backgroundColor: Colors.primary,
  },
  branchDoneText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  branchOptionActive: {
    backgroundColor: Colors.primaryLight,
  },
  branchText: {
    fontSize: 15,
    color: Colors.textPrimary,
    fontWeight: '500',
  },
  branchTextActive: {
    color: Colors.primary,
    fontWeight: '700',
  },
});
