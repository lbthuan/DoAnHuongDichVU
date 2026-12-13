import React, { useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../constants/Colors';
import { useApp } from '../context/AppContext';
import { useToast } from '../context/ToastContext';
import {
  countPermissions,
  STAFF_PERMISSIONS,
  STAFF_ROLE_LABEL,
  STAFF_ROLE_OPTIONS,
  STAFF_ROLE_PRESETS,
  roleKeyOf,
} from '../constants/staffPermissions';
import { EmptyState } from '../components/common/EmptyState';
import { PermissionToggleRow } from '../components/staff/PermissionToggleRow';
import { StaffPermissions, StaffRoleKey } from '../types';
import { formatDate } from '../utils/format';

export default function StaffPermissionsScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { findStaff, updateStaffPermissions, isAdmin } = useApp();
  const { showError } = useToast();
  const availableRoles = STAFF_ROLE_OPTIONS.filter((option) => isAdmin || option.key !== 'MANAGER');
  const canManagePermissions = isAdmin;

  /** Chỉ dùng đúng nhân viên theo id — không fallback sang người khác khi id sai */
  const staff = useMemo(() => findStaff(id ?? ''), [findStaff, id]);

  const initialRole = staff ? roleKeyOf(staff.role) : 'STAFF';
  const [role, setRole] = useState<StaffRoleKey>(initialRole);
  const [permissions, setPermissions] = useState<StaffPermissions>(
    staff?.permissions ?? STAFF_ROLE_PRESETS[initialRole]
  );
  const [submitting, setSubmitting] = useState(false);

  if (!staff) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <EmptyState
          icon="shield-outline"
          title="Không tìm thấy nhân viên"
          description="Nhân viên này có thể đã bị xoá khỏi hệ thống."
        />
      </SafeAreaView>
    );
  }

  const selectedCount = countPermissions(permissions);

  const changeRole = (nextRole: StaffRoleKey) => {
    setRole(nextRole);
    setPermissions(STAFF_ROLE_PRESETS[nextRole]);
  };

  const togglePermission = (key: keyof StaffPermissions, nextValue: boolean) => {
    setPermissions((prev) => ({
      ...prev,
      [key]: nextValue,
      ...(key === 'staff' && !nextValue ? { pricing: false } : {}),
    }));
    if (key === 'staff') setRole(nextValue ? 'MANAGER' : 'STAFF');
  };

  const savePermissions = async () => {
    if (submitting || !canManagePermissions) return;
    setSubmitting(true);
    try {
      await updateStaffPermissions(staff.id, STAFF_ROLE_LABEL[role], permissions);
      router.back();
    } catch {
      // Lỗi đã được ToastContext hiển thị
    } finally {
      setSubmitting(false);
    }
  };

  /** Bắt buộc xác nhận: quyền mới có hiệu lực ngay với nhân viên. */
  const save = () => {
    if (submitting || !canManagePermissions) return;
    Alert.alert(
      'Lưu phân quyền?',
      `${staff.name} · vai trò ${STAFF_ROLE_LABEL[role]}\n${selectedCount} quyền bật. Quyền mới có hiệu lực ngay.`,
      [
        { text: 'Kiểm tra lại', style: 'cancel' },
        { text: 'Lưu', onPress: () => void savePermissions() },
      ]
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <TouchableOpacity
          style={styles.iconBtn}
          hitSlop={8}
          activeOpacity={0.7}
          onPress={() => router.back()}
        >
          <Ionicons name="chevron-back" size={22} color={Colors.textPrimary} />
        </TouchableOpacity>

        <View style={styles.topBarText}>
          <Text style={styles.topBarTitle}>Phân quyền</Text>
          <Text style={styles.topBarSubtitle} numberOfLines={1}>
            {staff.name} · {staff.code}
          </Text>
        </View>

        <View style={styles.iconBtn} />
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.sectionTitle}>Vai trò</Text>
        <Text style={styles.sectionCaption}>
          {canManagePermissions
            ? 'Chọn vai trò để áp dụng bộ quyền mặc định, sau đó tinh chỉnh từng quyền bên dưới.'
            : 'Các quyền đang áp dụng cho nhân viên này.'}
        </Text>

        {canManagePermissions ? (
          <View style={styles.roleRow}>
            {availableRoles.map((option) => {
              const isActive = option.key === role;
              return (
                <TouchableOpacity
                  key={option.key}
                  style={[styles.roleBtn, isActive && styles.roleBtnActive]}
                  activeOpacity={0.85}
                  onPress={() => changeRole(option.key)}
                >
                  <Text style={[styles.roleText, isActive && styles.roleTextActive]}>
                    {option.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : (
          <Text style={styles.readOnlyRole}>{STAFF_ROLE_LABEL[role]}</Text>
        )}

        <View style={styles.permissionHeader}>
          <Text style={styles.sectionTitle}>Quyền truy cập</Text>
          <View style={styles.countBadge}>
            <Text style={styles.countBadgeText}>
              Đang chọn · {selectedCount} quyền
            </Text>
          </View>
        </View>

        <View style={styles.card}>
          {STAFF_PERMISSIONS.map((permission, index) => (
            <View key={permission.key} style={index > 0 ? styles.divider : undefined}>
              <PermissionToggleRow
                title={permission.title}
                description={permission.description}
                value={permissions[permission.key]}
                disabled={
                  !canManagePermissions ||
                  permission.locked ||
                  (permission.key === 'pricing' && (!isAdmin || role !== 'MANAGER'))
                }
                onDisabledPress={() =>
                  showError(
                    undefined,
                    !canManagePermissions
                      ? 'Chỉ Admin được thay đổi phân quyền nhân viên.'
                      : permission.locked
                      ? `“${permission.title}” luôn bật cho mọi tài khoản.`
                      : permission.key === 'pricing' && role !== 'MANAGER'
                        ? 'Quyền này chỉ áp dụng cho Quản lý.'
                        : 'Chỉ Admin được thay đổi phân quyền nhân viên.'
                  )
                }
                onValueChange={(nextValue) => togglePermission(permission.key, nextValue)}
              />
            </View>
          ))}
        </View>

        <View style={styles.noteBanner}>
          <View style={styles.noteIcon}>
            <Ionicons name="shield-half-outline" size={16} color={Colors.primary} />
          </View>
          <Text style={styles.noteText}>
            {canManagePermissions
              ? 'Quyền thay đổi sẽ áp dụng ngay sau khi lưu. Chỉ Admin được thay đổi phân quyền; Admin có thể cấp quyền giá bán chung cho Quản lý.'
              : 'Bạn đang xem quyền của nhân viên này. Chỉ Admin mới được thay đổi phân quyền; Quản lý chỉ chỉnh được giá bán chung khi được cấp quyền.'}
          </Text>
        </View>

        <Text style={styles.metaText}>
          Ngày vào làm: {staff.joinedAt ? formatDate(staff.joinedAt) : '--'}
        </Text>
      </ScrollView>

      {canManagePermissions && (
        <View style={styles.footer}>
          <TouchableOpacity
            style={styles.cancelBtn}
            activeOpacity={0.7}
            onPress={() => router.back()}
          >
            <Text style={styles.cancelText}>Hủy</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.saveBtn, submitting && { opacity: 0.5 }]}
            activeOpacity={0.85}
            disabled={submitting}
            onPress={save}
          >
            <Ionicons name="checkmark" size={18} color="#FFFFFF" />
            <Text style={styles.saveText}>Lưu phân quyền</Text>
          </TouchableOpacity>
        </View>
      )}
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
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 12,
  },
  iconBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBarText: {
    flex: 1,
    alignItems: 'center',
  },
  topBarTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: Colors.textPrimary,
    letterSpacing: -0.3,
  },
  topBarSubtitle: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 20,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  sectionCaption: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 6,
    lineHeight: 16,
  },
  roleRow: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: Colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 4,
    marginTop: 12,
    marginBottom: 20,
  },
  readOnlyRole: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textPrimary,
    marginTop: 10,
    marginBottom: 20,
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
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  countBadge: {
    backgroundColor: Colors.primaryLight,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  countBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primary,
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
  },
  noteBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#F1F7F3',
    borderWidth: 1,
    borderColor: '#DDEBE1',
    borderRadius: 12,
    padding: 12,
    marginTop: 16,
  },
  noteIcon: {
    width: 26,
    height: 26,
    borderRadius: 8,
    backgroundColor: '#E1F0E6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  noteText: {
    flex: 1,
    fontSize: 11,
    color: Colors.textSecondary,
    lineHeight: 16,
  },
  metaText: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 12,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 10,
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
    backgroundColor: Colors.surface,
  },
  cancelBtn: {
    flex: 1,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  cancelText: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  saveBtn: {
    flex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 48,
    borderRadius: 12,
    backgroundColor: Colors.primary,
  },
  saveText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
