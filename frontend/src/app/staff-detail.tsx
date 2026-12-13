import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Linking,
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
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../constants/Colors';
import { useApp } from '../context/AppContext';
import { orderService } from '../services/api';
import { Order } from '../types';
import {
  countPermissions,
  STAFF_PERMISSIONS,
  STAFF_ROLE_PRESETS,
  roleKeyOf,
  staffRoleDisplayLabel,
} from '../constants/staffPermissions';
import { EmptyState } from '../components/common/EmptyState';
import { FormField } from '../components/staff/FormField';
import { formatCompactCurrency, formatDate, formatDateTime } from '../utils/format';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Mốc "hôm nay" đặt ở phạm vi module để không gọi hàm không thuần khi render */
const NOW_MS = Date.now();

/** "Trần Hoàng Nam" -> "TN" */
const initialsOf = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
  return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
};

export default function StaffDetailScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const {
    findStaff,
    allBranches,
    isAdmin,
    can,
    updateStaff,
    lockStaff,
    unlockStaff,
    removeStaff,
  } = useApp();

  /** Chỉ lấy đúng nhân viên theo id — không fallback sang người khác khi id sai */
  const staff = useMemo(() => findStaff(id ?? ''), [findStaff, id]);

  const [editVisible, setEditVisible] = useState(false);
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [assignmentBranchIds, setAssignmentBranchIds] = useState<string[]>([]);
  const [lockVisible, setLockVisible] = useState(false);
  const [lockReason, setLockReason] = useState('');
  const [deleteVisible, setDeleteVisible] = useState(false);
  const [confirmName, setConfirmName] = useState('');

  /**
   * Đơn của riêng nhân viên này — tải từ API để số liệu không phụ thuộc danh sách gần nhất.
   * Lưu kèm staffId để không phải xoá state đồng bộ trong effect khi đổi nhân viên.
   */
  const staffId = staff?.id;
  const [staffOrdersState, setStaffOrdersState] = useState<{ staffId: string; list: Order[] } | null>(
    null
  );
  useEffect(() => {
    if (!staffId) return;
    let active = true;
    orderService
      .getOrders({ cashierId: staffId, page: 1, limit: 500 })
      .then((list) => {
        if (active) setStaffOrdersState({ staffId, list });
      })
      .catch(() => {
        if (active) setStaffOrdersState({ staffId, list: [] });
      });
    return () => {
      active = false;
    };
  }, [staffId]);
  const staffOrders = useMemo(
    () => (staffOrdersState && staffOrdersState.staffId === staffId ? staffOrdersState.list : []),
    [staffOrdersState, staffId]
  );

  const stats = useMemo(() => {
    const revenue = staffOrders
      .filter((order) => order.status === 'COMPLETED')
      .reduce((sum, order) => sum + order.totalAmount, 0);
    const workedDays = staff?.joinedAt
      ? Math.max(
          0,
          Math.floor((NOW_MS - new Date(staff.joinedAt).getTime()) / DAY_MS)
        )
      : 0;
    return { sold: staffOrders.length, revenue, workedDays };
  }, [staff, staffOrders]);

  if (!staff) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <EmptyState
          icon="person-outline"
          title="Không tìm thấy nhân viên"
          description="Nhân viên này có thể đã bị xoá khỏi hệ thống."
        />
        <TouchableOpacity
          style={styles.backToListBtn}
          activeOpacity={0.85}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/staff' as any))}
        >
          <Text style={styles.backToListText}>Quay lại danh sách</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const isLocked = staff.status === 'LOCKED';
  const branchName =
    allBranches.find((branch) => branch.id === staff.branchId)?.name ?? 'Chưa xác định';
  const assignedBranchNames = allBranches
    .filter((branch) =>
      (staff.branchIds?.length ? staff.branchIds : [staff.branchId]).includes(branch.id)
    )
    .map((branch) => branch.name);
  const permissions = staff.permissions ?? STAFF_ROLE_PRESETS[roleKeyOf(staff.role)];
  const roleLabel = staffRoleDisplayLabel(staff.role);
  const enabledPermissions = STAFF_PERMISSIONS.filter((item) => permissions[item.key]);
  const permissionCount = countPermissions(permissions);

  const openEdit = () => {
    setPhone(staff.phone);
    setEmail(staff.email);
    setAssignmentBranchIds(staff.branchIds?.length ? staff.branchIds : [staff.branchId]);
    setEditVisible(true);
  };

  const saveEdit = async () => {
    try {
      await updateStaff(staff.id, {
        phone: phone.trim(),
        email: email.trim(),
        ...(isAdmin ? { branchIds: assignmentBranchIds } : {}),
      });
      setEditVisible(false);
    } catch {
      // Lỗi đã được ToastContext hiển thị
    }
  };

  const openLock = () => {
    setLockReason(staff.lockReason ?? '');
    setLockVisible(true);
  };

  const confirmLock = async () => {
    try {
      await lockStaff(staff.id, lockReason.trim() || undefined);
      setLockVisible(false);
    } catch {
      // Lỗi đã được ToastContext hiển thị
    }
  };

  const unlockNow = async () => {
    try {
      await unlockStaff(staff.id);
    } catch {
      // Lỗi đã được ToastContext hiển thị
    }
  };

  /** Bắt buộc xác nhận trước khi mở khoá tài khoản. */
  const confirmUnlock = () => {
    Alert.alert(
      `Mở khoá ${staff.name}?`,
      'Nhân viên sẽ đăng nhập và thao tác lại được ngay.',
      [
        { text: 'Để sau', style: 'cancel' },
        { text: 'Mở khoá', onPress: () => void unlockNow() },
      ]
    );
  };

  const openDelete = () => {
    setConfirmName('');
    setDeleteVisible(true);
  };

  const confirmDelete = async () => {
    if (confirmName.trim() !== staff.name) return;
    try {
      await removeStaff(staff.id);
      setDeleteVisible(false);
      router.back();
    } catch {
      // Lỗi đã được ToastContext hiển thị
    }
  };

  const canDelete = confirmName.trim() === staff.name;
  const canManageStaff = can('staff');
  const canManagePermissions = isAdmin;

  const openPhone = async () => {
    const phoneNumber = staff.phone?.trim();
    if (!phoneNumber) return;
    try {
      await Linking.openURL(`tel:${phoneNumber.replace(/[^+\d]/g, '')}`);
    } catch {
      Alert.alert('Không thể gọi điện', 'Thiết bị chưa hỗ trợ chức năng gọi điện.');
    }
  };

  const openEmail = async () => {
    const emailAddress = staff.email?.trim();
    if (!emailAddress) return;
    try {
      await Linking.openURL(`mailto:${emailAddress}`);
    } catch {
      Alert.alert('Không thể mở email', 'Thiết bị chưa có ứng dụng email được thiết lập.');
    }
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
          <Text style={styles.topBarTitle}>Hồ sơ nhân viên</Text>
          <Text style={styles.topBarSubtitle} numberOfLines={1}>
            {staff.code} · {branchName}
          </Text>
        </View>

        {canManageStaff ? (
          <TouchableOpacity style={styles.iconBtn} hitSlop={8} activeOpacity={0.7} onPress={openEdit}>
            <Ionicons name="create-outline" size={20} color={Colors.textPrimary} />
          </TouchableOpacity>
        ) : (
          <View style={styles.iconBtn} />
        )}
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Thẻ hồ sơ */}
        <View style={styles.profileCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initialsOf(staff.name)}</Text>
          </View>

          <Text style={styles.profileName}>{staff.name}</Text>
          <Text style={styles.profileMeta}>
            {staff.code} · {roleLabel}
          </Text>

          <View style={styles.chipRow}>
            <View style={styles.roleChip}>
              <Text style={styles.roleChipText}>{roleLabel}</Text>
            </View>
            <View style={[styles.statusChip, isLocked ? styles.statusChipLocked : styles.statusChipActive]}>
              <Text
                style={[
                  styles.statusChipText,
                  isLocked ? styles.statusChipTextLocked : styles.statusChipTextActive,
                ]}
              >
                {isLocked ? 'Đã khoá' : 'Chưa khoá'}
              </Text>
            </View>
          </View>

          <View style={styles.statsRow}>
            <View style={styles.statBox}>
              <Text style={styles.statValue}>{stats.sold}</Text>
              <Text style={styles.statLabel}>Đơn bán</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statBox}>
              <Text style={styles.statValue}>{formatCompactCurrency(stats.revenue)}</Text>
              <Text style={styles.statLabel}>Doanh thu</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statBox}>
              <Text style={styles.statValue}>{stats.workedDays}</Text>
              <Text style={styles.statLabel}>Ngày làm</Text>
            </View>
          </View>
        </View>

        {isLocked && (
          <View style={styles.lockedBanner}>
            <View style={styles.bannerIconBox}>
              <Ionicons name="alert-circle-outline" size={16} color={Colors.warningOrange} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.lockedTitle}>Tài khoản đang bị khoá</Text>
              <Text style={styles.lockedText}>
                {staff.lockReason
                  ? `Lý do: ${staff.lockReason}. Nhân viên không thể đăng nhập cho tới khi được mở khoá.`
                  : 'Nhân viên không thể đăng nhập hoặc thao tác trên hệ thống cho tới khi được mở khoá.'}
              </Text>
            </View>
          </View>
        )}

        {/* Thông tin cá nhân */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Thông tin cá nhân</Text>
          {canManageStaff && (
            <TouchableOpacity activeOpacity={0.7} onPress={openEdit}>
              <Text style={styles.sectionLink}>Sửa</Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.card}>
          <InfoRow
            icon="call-outline"
            label="Số điện thoại"
            value={staff.phone || 'Chưa cập nhật'}
            onPress={staff.phone ? openPhone : undefined}
          />
          <View style={styles.divider} />
          <InfoRow icon="mail-outline" label="Email" value={staff.email} onPress={openEmail} />
          <View style={styles.divider} />
          <InfoRow
            icon="business-outline"
            label="Chi nhánh làm việc"
            value={assignedBranchNames.join(', ') || branchName}
          />
          <View style={styles.divider} />
          <InfoRow
            icon="calendar-outline"
            label="Ngày vào làm"
            value={staff.joinedAt ? formatDate(staff.joinedAt) : 'Chưa cập nhật'}
          />
          <View style={styles.divider} />
          <InfoRow
            icon="time-outline"
            label="Đăng nhập cuối"
            value={staff.lastLoginAt ? formatDateTime(staff.lastLoginAt) : 'Chưa đăng nhập'}
          />
        </View>

        {/* Quyền truy cập */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Quyền truy cập</Text>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => router.push(`/staff-permissions?id=${staff.id}` as any)}
          >
            <Text style={styles.sectionLink}>Xem tất cả</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          <View style={styles.permissionChips}>
            {enabledPermissions.slice(0, 4).map((item) => (
              <View key={item.key} style={styles.permissionChip}>
                <Ionicons name="checkmark" size={13} color={Colors.primary} />
                <Text style={styles.permissionChipText} numberOfLines={1}>
                  {item.title}
                </Text>
              </View>
            ))}
          </View>

          <Text style={styles.permissionHint}>
            {permissionCount}/{STAFF_PERMISSIONS.length} quyền đang bật · vai trò {roleLabel}
          </Text>

          {canManagePermissions && (
            <TouchableOpacity
              style={styles.outlineBtn}
              activeOpacity={0.85}
              onPress={() => router.push(`/staff-permissions?id=${staff.id}` as any)}
            >
              <Ionicons name="shield-checkmark-outline" size={16} color={Colors.primary} />
              <Text style={styles.outlineBtnText}>Chỉnh sửa quyền</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Quản lý tài khoản */}
        {canManageStaff && (
          <>
            <Text style={[styles.sectionTitle, styles.sectionTitleStandalone]}>Quản lý tài khoản</Text>

            <View style={styles.card}>
              <AccountRow
                icon="key-outline"
                title="Mật khẩu đăng nhập"
                description="Chưa cấu hình gửi email — nhờ Admin đặt lại qua backend"
              />
              <View style={styles.divider} />
              <AccountRow
                icon={isLocked ? 'lock-open-outline' : 'ban-outline'}
                title={isLocked ? 'Mở khoá tài khoản' : 'Khoá tài khoản'}
                description={
                  isLocked
                    ? 'Cho phép nhân viên đăng nhập và làm việc trở lại'
                    : 'Tạm ngừng đăng nhập cho tới khi mở khoá'
                }
                onPress={isLocked ? confirmUnlock : openLock}
              />
              <View style={styles.divider} />
              <AccountRow
                icon="trash-outline"
                title="Xoá nhân viên"
                description="Xoá vĩnh viễn hồ sơ khỏi hệ thống"
                danger
                onPress={openDelete}
              />
            </View>
          </>
        )}

        <View style={styles.bottomSpacer} />
      </ScrollView>

      {/* Sửa thông tin liên hệ */}
      <Modal
        visible={editVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setEditVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Sửa thông tin nhân viên</Text>
            <Text style={styles.modalDescription}>
              Cập nhật liên hệ{isAdmin ? ' và phân công chi nhánh làm việc' : ''}.
            </Text>

            <View style={styles.modalFields}>
              <FormField
                label="Số điện thoại"
                value={phone}
                onChangeText={setPhone}
                placeholder="090 123 4567"
                keyboardType="phone-pad"
              />
              <FormField
                label="Email đăng nhập"
                value={email}
                onChangeText={setEmail}
                placeholder="nhanvien@cuahang.vn"
                keyboardType="email-address"
                autoCapitalize="none"
              />
              {isAdmin && (
                <View style={styles.assignmentPicker}>
                  <Text style={styles.dialogLabel}>Chi nhánh làm việc</Text>
                  {allBranches.map((branch) => {
                    const selected = assignmentBranchIds.includes(branch.id);
                    const isPrimary = branch.id === staff.branchId;
                    return (
                      <TouchableOpacity
                        key={branch.id}
                        style={styles.assignmentOption}
                        activeOpacity={isPrimary ? 1 : 0.75}
                        disabled={isPrimary}
                        onPress={() =>
                          setAssignmentBranchIds((prev) =>
                            prev.includes(branch.id)
                              ? prev.filter((id) => id !== branch.id)
                              : [...prev, branch.id]
                          )
                        }
                      >
                        <Ionicons
                          name={selected ? 'checkbox' : 'square-outline'}
                          size={19}
                          color={selected ? Colors.primary : Colors.textMuted}
                        />
                        <Text style={styles.assignmentOptionText}>{branch.name}</Text>
                        {isPrimary && (
                          <Text style={styles.primaryBranchLabel}>Chi nhánh chính</Text>
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.ghostBtn}
                activeOpacity={0.7}
                onPress={() => setEditVisible(false)}
              >
                <Text style={styles.ghostBtnText}>Hủy</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primaryBtn, !email.trim() && styles.btnDisabled]}
                activeOpacity={0.85}
                disabled={!email.trim()}
                onPress={saveEdit}
              >
                <Text style={styles.primaryBtnText}>Lưu thay đổi</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Khoá tài khoản */}
      <Modal
        visible={lockVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setLockVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalCard}>
            <View style={styles.dialogIcon}>
              <Ionicons name="lock-closed-outline" size={22} color={Colors.primary} />
            </View>

            <Text style={styles.dialogTitle}>Khoá tài khoản {staff.name}?</Text>
            <Text style={styles.dialogDescription}>
              Nhân viên sẽ không thể đăng nhập và thực hiện thao tác cho tới khi được mở khoá. Bạn
              có thể mở lại bất cứ lúc nào.
            </Text>

            <Text style={styles.dialogLabel}>Lý do khoá (không bắt buộc)</Text>
            <View style={styles.dialogInputBox}>
              <TextInput
                style={styles.dialogInput}
                value={lockReason}
                onChangeText={setLockReason}
                placeholder="Nhập lý do…"
                placeholderTextColor={Colors.textMuted}
                autoCorrect={false}
              />
            </View>

            <TouchableOpacity
              style={styles.primaryBtnWide}
              activeOpacity={0.85}
              onPress={confirmLock}
            >
              <Text style={styles.primaryBtnText}>Khoá tài khoản</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.cancelBtnWide}
              activeOpacity={0.7}
              onPress={() => setLockVisible(false)}
            >
              <Text style={styles.ghostBtnText}>Hủy</Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Xoá nhân viên */}
      <Modal
        visible={deleteVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setDeleteVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalCard}>
            <View style={[styles.dialogIcon, styles.dialogIconDanger]}>
              <Ionicons name="trash-outline" size={22} color="#DC2626" />
            </View>

            <Text style={styles.dialogTitle}>Xoá nhân viên {staff.name}?</Text>
            <Text style={styles.dialogDescription}>
              Nhân viên sẽ bị xoá khỏi hệ thống và không thể truy cập. Bạn không thể hoàn tác sau
              khi xoá.
            </Text>

            <View style={styles.warningNote}>
              <Ionicons name="alert-circle-outline" size={15} color={Colors.warningOrange} />
              <Text style={styles.warningNoteText}>
                Hành động này không thể hoàn tác. Hãy chắc chắn trước khi xoá.
              </Text>
            </View>

            <Text style={styles.dialogLabel}>Nhập tên nhân viên để xác nhận</Text>
            <View style={styles.dialogInputBox}>
              <TextInput
                style={styles.dialogInput}
                value={confirmName}
                onChangeText={setConfirmName}
                placeholder={staff.name}
                placeholderTextColor={Colors.textMuted}
                autoCorrect={false}
              />
            </View>

            <TouchableOpacity
              style={[styles.dangerBtnWide, !canDelete && styles.btnDisabled]}
              activeOpacity={0.85}
              disabled={!canDelete}
              onPress={confirmDelete}
            >
              <Text style={styles.primaryBtnText}>Xoá nhân viên</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.cancelBtnWide}
              activeOpacity={0.7}
              onPress={() => setDeleteVisible(false)}
            >
              <Text style={styles.ghostBtnText}>Hủy</Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

interface InfoRowProps {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  onPress?: () => void;
}

const InfoRow: React.FC<InfoRowProps> = ({ icon, label, value, onPress }) => (
  <TouchableOpacity
    style={styles.infoRow}
    activeOpacity={onPress ? 0.65 : 1}
    disabled={!onPress}
    onPress={onPress}
    accessibilityRole={onPress ? 'button' : undefined}
    accessibilityLabel={onPress ? `${label}: ${value}` : undefined}
  >
    <View style={styles.infoIcon}>
      <Ionicons name={icon} size={16} color={Colors.primary} />
    </View>
    <View style={styles.flex}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  </TouchableOpacity>
);

interface AccountRowProps {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  description: string;
  /** Bỏ trống = hàng chỉ để hiển thị, không bấm được */
  onPress?: () => void;
  danger?: boolean;
}

const AccountRow: React.FC<AccountRowProps> = ({
  icon,
  title,
  description,
  onPress,
  danger = false,
}) => (
  <TouchableOpacity
    style={styles.accountRow}
    activeOpacity={0.8}
    onPress={onPress}
    disabled={!onPress}
  >
    <View style={[styles.infoIcon, danger && styles.infoIconDanger]}>
      <Ionicons name={icon} size={16} color={danger ? '#DC2626' : Colors.primary} />
    </View>
    <View style={styles.flex}>
      <Text style={[styles.accountTitle, danger && styles.accountTitleDanger]}>{title}</Text>
      <Text style={styles.accountDescription} numberOfLines={2}>
        {description}
      </Text>
    </View>
    {onPress ? <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} /> : null}
  </TouchableOpacity>
);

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
    paddingBottom: 24,
  },
  profileCard: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingTop: 20,
    paddingBottom: 4,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 24,
    fontWeight: '800',
    color: Colors.primary,
    letterSpacing: -0.5,
  },
  profileName: {
    fontSize: 20,
    fontWeight: '800',
    color: Colors.textPrimary,
    marginTop: 12,
    letterSpacing: -0.4,
  },
  profileMeta: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 3,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
  },
  roleChip: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: Colors.primaryBorder,
    backgroundColor: Colors.primaryLight,
  },
  roleChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primary,
  },
  statusChip: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  statusChipActive: {
    backgroundColor: Colors.statusSuccessBg,
  },
  statusChipLocked: {
    backgroundColor: Colors.warningBg,
  },
  statusChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  statusChipTextActive: {
    color: Colors.statusSuccess,
  },
  statusChipTextLocked: {
    color: '#92400E',
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'stretch',
    marginTop: 18,
    paddingTop: 14,
    paddingBottom: 14,
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
  },
  statBox: {
    flex: 1,
    alignItems: 'center',
  },
  statDivider: {
    width: 1,
    height: 28,
    backgroundColor: Colors.borderLight,
  },
  statValue: {
    fontSize: 17,
    fontWeight: '800',
    color: Colors.textPrimary,
    letterSpacing: -0.3,
  },
  statLabel: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 4,
  },
  lockedBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#FDF9EC',
    borderWidth: 1,
    borderColor: '#F3E6C4',
    borderRadius: 14,
    padding: 12,
    marginTop: 12,
  },
  bannerIconBox: {
    width: 26,
    height: 26,
    borderRadius: 8,
    backgroundColor: '#FAEFD2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockedTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: Colors.warningOrange,
  },
  lockedText: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 3,
    lineHeight: 16,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 20,
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  sectionTitleStandalone: {
    marginTop: 20,
    marginBottom: 10,
  },
  sectionLink: {
    fontSize: 12,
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
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  infoIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoIconDanger: {
    backgroundColor: '#FEE2E2',
  },
  infoLabel: {
    fontSize: 11,
    color: Colors.textSecondary,
  },
  infoValue: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
    marginTop: 3,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.borderLight,
  },
  permissionChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 12,
  },
  permissionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexGrow: 1,
    minWidth: '46%',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: '#FAFBFA',
  },
  permissionChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.textPrimary,
    flexShrink: 1,
  },
  permissionHint: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 10,
  },
  outlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.primaryBorder,
    backgroundColor: Colors.primaryLight,
    marginTop: 12,
    marginBottom: 12,
  },
  outlineBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primary,
  },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  accountTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  accountTitleDanger: {
    color: '#DC2626',
  },
  accountDescription: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 3,
  },
  bottomSpacer: {
    height: 12,
  },
  backToListBtn: {
    alignSelf: 'center',
    height: 46,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
    marginBottom: 20,
  },
  backToListText: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  modalCard: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    padding: 20,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  modalDescription: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 4,
    lineHeight: 17,
  },
  modalFields: {
    gap: 14,
    marginTop: 16,
  },
  assignmentPicker: {
    gap: 8,
  },
  assignmentOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 36,
  },
  assignmentOptionText: {
    flex: 1,
    fontSize: 13,
    color: Colors.textPrimary,
  },
  primaryBranchLabel: {
    fontSize: 10,
    color: Colors.primary,
    fontWeight: '700',
  },
  modalActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 18,
  },
  ghostBtn: {
    flex: 1,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  ghostBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  primaryBtn: {
    flex: 2,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: Colors.primary,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  btnDisabled: {
    opacity: 0.45,
  },
  dialogIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  dialogIconDanger: {
    backgroundColor: '#FEE2E2',
  },
  dialogTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: Colors.textPrimary,
    textAlign: 'center',
    marginTop: 12,
    lineHeight: 23,
  },
  dialogDescription: {
    fontSize: 12,
    color: Colors.textSecondary,
    textAlign: 'center',
    marginTop: 8,
    lineHeight: 18,
  },
  dialogLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textSecondary,
    marginTop: 16,
    marginBottom: 8,
  },
  dialogInputBox: {
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: '#FAFBFA',
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  dialogInput: {
    fontSize: 14,
    color: Colors.textPrimary,
    paddingVertical: 0,
  },
  primaryBtnWide: {
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: Colors.primary,
    marginTop: 18,
  },
  dangerBtnWide: {
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#DC2626',
    marginTop: 18,
  },
  cancelBtnWide: {
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    marginTop: 6,
  },
  warningNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FDF9EC',
    borderWidth: 1,
    borderColor: '#F3E6C4',
    borderRadius: 10,
    padding: 10,
    marginTop: 14,
  },
  warningNoteText: {
    flex: 1,
    fontSize: 11,
    color: Colors.warningOrange,
    lineHeight: 16,
  },
});
