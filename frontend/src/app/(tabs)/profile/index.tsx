import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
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
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../../constants/Colors';
import { useApp } from '../../../context/AppContext';
import { ApiError, authService, UserProfile } from '../../../services/api';
import { ScreenHeader } from '../../../components/common/ScreenHeader';
import { FormField } from '../../../components/staff/FormField';
import { formatDate } from '../../../utils/format';

const ROLE_LABELS: Record<string, string> = {
  ADMIN: 'Quản trị viên',
  MANAGER: 'Quản lý chi nhánh',
  STAFF: 'Nhân viên',
};

const initialsOf = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
  return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
};

export default function ProfileScreen() {
  const { currentUser, allBranches, logout, updateProfile, changePassword, requestPasswordChangeCode } = useApp();

  const confirmLogout = () => {
    Alert.alert('Đăng xuất', 'Bạn chắc chắn muốn đăng xuất không?', [
      { text: 'Hủy', style: 'cancel' },
      { text: 'Đăng xuất', style: 'destructive', onPress: logout },
    ]);
  };

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const [editVisible, setEditVisible] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profilePassword, setProfilePassword] = useState('');
  const [profileError, setProfileError] = useState('');

  const [passwordVisible, setPasswordVisible] = useState(false);
  const [passwordStep, setPasswordStep] = useState<'email' | 'change'>('email');
  const [passwordEmail, setPasswordEmail] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [sendingPasswordCode, setSendingPasswordCode] = useState(false);
  const [passwordCodeSent, setPasswordCodeSent] = useState(false);
  const [passwordCodeExpiresAt, setPasswordCodeExpiresAt] = useState<number | null>(null);
  const [passwordCodeSecondsLeft, setPasswordCodeSecondsLeft] = useState(0);

  useEffect(() => {
    let active = true;
    authService
      .getProfile()
      .then((data) => {
        if (active) setProfile(data);
      })
      .catch(() => {
        // Lỗi mạng đã được xử lý ở luồng đăng nhập; giữ thông tin từ phiên hiện tại.
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!passwordCodeExpiresAt) return;
    const updateCountdown = () => {
      setPasswordCodeSecondsLeft(Math.max(0, Math.ceil((passwordCodeExpiresAt - Date.now()) / 1000)));
    };
    updateCountdown();
    const timer = setInterval(updateCountdown, 1000);
    return () => clearInterval(timer);
  }, [passwordCodeExpiresAt]);

  const displayName = profile?.name ?? currentUser.name;
  const displayEmail = profile?.email ?? currentUser.email;
  const displayPhone = profile?.phone ?? '';
  const displayRole = profile?.staffRole || currentUser.staffRole || ROLE_LABELS[profile?.role ?? currentUser.role] || currentUser.role;
  const branch = allBranches.find((item) => item.id === (profile?.branchId ?? currentUser.branchId));

  const openEdit = () => {
    setName(displayName);
    setPhone(displayPhone);
    setEmail(displayEmail);
    setProfilePassword('');
    setProfileError('');
    setEditVisible(true);
  };

  const saveProfile = async () => {
    if (!name.trim()) {
      setProfileError('Vui lòng nhập họ và tên.');
      return;
    }
    if (!profilePassword) {
      setProfileError('Vui lòng nhập mật khẩu hiện tại để lưu thay đổi.');
      return;
    }
    setProfileError('');
    setSavingProfile(true);
    try {
      await updateProfile({
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim(),
        password: profilePassword,
      });
      setProfile((prev) =>
        prev ? { ...prev, name: name.trim(), phone: phone.trim(), email: email.trim() } : prev
      );
      setProfilePassword('');
      setEditVisible(false);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Không thể cập nhật thông tin cá nhân.';
      setProfileError(message);
      if (error instanceof ApiError && error.code === 'PASSWORD_LOCKED') {
        setEditVisible(false);
        logout();
        Alert.alert('Tài khoản tạm khoá', message);
      }
    } finally {
      setSavingProfile(false);
    }
  };

  const openPassword = () => {
    setPasswordStep('email');
    setPasswordEmail('');
    setVerificationCode('');
    setNewPassword('');
    setConfirmPassword('');
    setPasswordError('');
    setPasswordCodeSent(false);
    setPasswordCodeExpiresAt(null);
    setPasswordCodeSecondsLeft(0);
    setPasswordVisible(true);
  };

  const sendPasswordCode = async () => {
    const normalizedEmail = passwordEmail.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalizedEmail)) {
      setPasswordError('Vui lòng nhập địa chỉ email hợp lệ.');
      return;
    }
    const accountEmail = (profile?.email ?? currentUser.email ?? '').trim().toLowerCase();
    if (normalizedEmail !== accountEmail) {
      setPasswordError('Không đúng email, vui lòng nhập lại.');
      return;
    }
    setPasswordError('');
    setSendingPasswordCode(true);
    try {
      await requestPasswordChangeCode(normalizedEmail);
      setPasswordCodeSent(true);
      setPasswordEmail(normalizedEmail);
      setPasswordStep('change');
      const expiresAt = Date.now() + 10 * 60 * 1000;
      setPasswordCodeExpiresAt(expiresAt);
      setPasswordCodeSecondsLeft(10 * 60);
    } catch {
      // ToastContext hiển thị lỗi gửi mã.
    } finally {
      setSendingPasswordCode(false);
    }
  };

  const savePassword = async () => {
    if (!/^\d{6}$/.test(verificationCode.trim())) {
      setPasswordError('Vui lòng nhập mã xác minh gồm 6 chữ số.');
      return;
    }
    if (!passwordCodeSent || passwordCodeSecondsLeft <= 0) {
      setPasswordError('Mã xác minh đã hết hạn. Hãy gửi mã mới.');
      return;
    }
    if (newPassword.length < 6) {
      setPasswordError('Mật khẩu mới phải có ít nhất 6 ký tự.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Mật khẩu xác nhận không khớp.');
      return;
    }
    setPasswordError('');
    setSavingPassword(true);
    try {
      await changePassword({
        email: passwordEmail.trim(),
        newPassword,
        verificationCode: verificationCode.trim(),
      });
      setPasswordVisible(false);
    } catch {
      // ToastContext đã hiển thị lỗi
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <ScreenHeader eyebrow="TÀI KHOẢN CỦA TÔI" title="Cá nhân" />

        {/* Thẻ hồ sơ */}
        <View style={styles.profileCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initialsOf(displayName)}</Text>
          </View>

          <Text style={styles.profileName}>{displayName}</Text>
          <Text style={styles.profileMeta}>
            {profile?.code ? `${profile.code} · ` : ''}
            {displayRole}
          </Text>

          <View style={styles.chipRow}>
            <View style={styles.roleChip}>
              <Text style={styles.roleChipText}>
                {displayRole}
              </Text>
            </View>
            <View style={styles.statusChip}>
              <Text style={styles.statusChipText}>Đang đăng nhập</Text>
            </View>
          </View>

          {loading && <ActivityIndicator style={styles.loader} color={Colors.primary} />}
        </View>

        {/* Thông tin cá nhân */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Thông tin cá nhân</Text>
          <TouchableOpacity activeOpacity={0.7} onPress={openEdit}>
            <Text style={styles.sectionLink}>Sửa</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          <InfoRow icon="call-outline" label="Số điện thoại" value={displayPhone || 'Chưa cập nhật'} />
          <View style={styles.divider} />
          <InfoRow icon="mail-outline" label="Email đăng nhập" value={displayEmail} />
          <View style={styles.divider} />
          <InfoRow
            icon="business-outline"
            label="Chi nhánh làm việc"
            value={branch?.name ?? 'Tất cả chi nhánh'}
          />
          <View style={styles.divider} />
          <InfoRow
            icon="calendar-outline"
            label="Ngày vào làm"
            value={profile?.joinedAt ? formatDate(profile.joinedAt) : 'Chưa cập nhật'}
          />
        </View>

        {/* Bảo mật */}
        <Text style={[styles.sectionTitle, styles.sectionTitleStandalone]}>Bảo mật & tài khoản</Text>

        <View style={styles.card}>
          <ActionRow
            icon="create-outline"
            title="Chỉnh sửa thông tin cá nhân"
            description="Đổi tên hiển thị, số điện thoại, email"
            onPress={openEdit}
          />
          <View style={styles.divider} />
          <ActionRow
            icon="lock-closed-outline"
            title="Đổi mật khẩu"
            description="Cập nhật mật khẩu đăng nhập của bạn"
            onPress={openPassword}
          />
          <View style={styles.divider} />
          <ActionRow
            icon="log-out-outline"
            title="Đăng xuất"
            description="Thoát khỏi tài khoản trên thiết bị này"
            danger
            onPress={confirmLogout}
          />
        </View>

        <Text style={styles.footerNote}>StoreOps · Quản lý cửa hàng tiện lợi</Text>
      </ScrollView>

      {/* Sửa thông tin cá nhân */}
      <Modal
        visible={editVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setEditVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <ScrollView
            style={styles.modalCard}
            contentContainerStyle={styles.modalCardContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.modalTitle}>Chỉnh sửa thông tin</Text>
            <Text style={styles.modalDescription}>
              Cập nhật thông tin hiển thị và liên hệ của bạn.
            </Text>

            <View style={styles.modalFields}>
              <FormField
                label="Họ và tên"
                required
                value={name}
                onChangeText={setName}
                placeholder="Nguyễn Văn A"
              />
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
                placeholder="tenban@cuahang.vn"
                keyboardType="email-address"
                autoCapitalize="none"
              />
              <FormField
                label="Mật khẩu hiện tại"
                required
                isPassword
                value={profilePassword}
                onChangeText={(text) => {
                  setProfilePassword(text);
                  setProfileError('');
                }}
                placeholder="Nhập mật khẩu để xác nhận"
                hint="Cần nhập đúng mật khẩu hiện tại mới lưu được thay đổi."
              />
              {!!profileError && (
                <View style={styles.profileErrorBox}>
                  <Ionicons name="alert-circle-outline" size={15} color="#DC2626" />
                  <Text style={styles.profileErrorText}>{profileError}</Text>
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
                style={[styles.primaryBtn, (!name.trim() || savingProfile) && styles.btnDisabled]}
                activeOpacity={0.85}
                disabled={!name.trim() || savingProfile}
                onPress={saveProfile}
              >
                <Text style={styles.primaryBtnText}>
                  {savingProfile ? 'Đang lưu…' : 'Lưu thay đổi'}
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

      {/* Đổi mật khẩu */}
      <Modal
        visible={passwordVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPasswordVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <ScrollView
            style={styles.modalCard}
            contentContainerStyle={styles.modalCardContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.dialogIcon}>
              <Ionicons name="lock-closed-outline" size={22} color={Colors.primary} />
            </View>

            <Text style={[styles.modalTitle, styles.centerText]}>Đổi mật khẩu</Text>
            <Text style={[styles.modalDescription, styles.centerText]}>
              {passwordStep === 'email'
                ? 'Nhập email đang lưu trong tài khoản để nhận mã xác minh.'
                : 'Nhập mã vừa gửi tới email rồi đặt mật khẩu mới.'}
            </Text>

            <View style={[styles.modalFields, passwordStep === 'change' && styles.modalFieldsCompact]}>
              {passwordStep === 'email' ? (
                <FormField
                  label="Email tài khoản"
                  required
                  value={passwordEmail}
                  onChangeText={(text) => {
                    setPasswordEmail(text);
                    setPasswordError('');
                  }}
                  placeholder="email@cuahang.vn"
                  keyboardType="email-address"
                  autoCapitalize="none"
                />
              ) : (
                <>
                  <Text style={styles.verifiedEmail}>Mã được gửi tới {passwordEmail}</Text>
                  <FormField
                    label="Mã xác minh email"
                    required
                    value={verificationCode}
                    onChangeText={(text) => {
                      setVerificationCode(text.replace(/\D/g, '').slice(0, 6));
                      setPasswordError('');
                    }}
                    placeholder="Nhập mã 6 chữ số"
                    keyboardType="number-pad"
                    maxLength={6}
                    hint={passwordCodeSecondsLeft > 0
                      ? `Mã còn hiệu lực ${Math.floor(passwordCodeSecondsLeft / 60)}:${String(passwordCodeSecondsLeft % 60).padStart(2, '0')}.`
                      : 'Mã đã hết hạn. Hãy gửi mã mới.'}
                  />
                  <TouchableOpacity
                    style={styles.inlineAction}
                    activeOpacity={0.7}
                    disabled={sendingPasswordCode}
                    onPress={() => void sendPasswordCode()}
                  >
                    <Text style={styles.inlineActionText}>
                      {sendingPasswordCode ? 'Đang gửi…' : 'Gửi lại mã'}
                    </Text>
                  </TouchableOpacity>
                  <FormField
                    label="Mật khẩu mới"
                    required
                    isPassword
                    value={newPassword}
                    onChangeText={(text) => {
                      setNewPassword(text);
                      setPasswordError('');
                    }}
                    placeholder="Ít nhất 6 ký tự"
                  />
                  <FormField
                    label="Xác nhận mật khẩu mới"
                    required
                    isPassword
                    value={confirmPassword}
                    onChangeText={(text) => {
                      setConfirmPassword(text);
                      setPasswordError('');
                    }}
                    placeholder="Nhập lại mật khẩu mới"
                  />
                </>
              )}
            </View>

            {passwordStep === 'email' && (
              <TouchableOpacity
                style={[styles.primaryBtnWide, sendingPasswordCode && styles.btnDisabled]}
                activeOpacity={0.85}
                disabled={sendingPasswordCode}
                onPress={() => void sendPasswordCode()}
              >
                <Text style={styles.primaryBtnText}>
                  {sendingPasswordCode ? 'Đang gửi mã…' : 'Gửi mã xác minh'}
                </Text>
              </TouchableOpacity>
            )}

            {!!passwordError && (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle-outline" size={15} color="#DC2626" />
                <Text style={styles.errorText}>{passwordError}</Text>
              </View>
            )}

            {passwordStep === 'change' && (
              <TouchableOpacity
                style={[styles.primaryBtnWide, savingPassword && styles.btnDisabled]}
                activeOpacity={0.85}
                disabled={savingPassword}
                onPress={savePassword}
              >
                <Text style={styles.primaryBtnText}>
                  {savingPassword ? 'Đang cập nhật…' : 'Cập nhật mật khẩu'}
                </Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={styles.dangerBtnWide}
              activeOpacity={0.85}
              onPress={() => setPasswordVisible(false)}
            >
              <Text style={styles.dangerBtnText}>Hủy</Text>
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

interface InfoRowProps {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
}

const InfoRow: React.FC<InfoRowProps> = ({ icon, label, value }) => (
  <View style={styles.infoRow}>
    <View style={styles.infoIcon}>
      <Ionicons name={icon} size={16} color={Colors.primary} />
    </View>
    <View style={styles.flex}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  </View>
);

interface ActionRowProps {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  description: string;
  onPress: () => void;
  danger?: boolean;
}

const ActionRow: React.FC<ActionRowProps> = ({
  icon,
  title,
  description,
  onPress,
  danger = false,
}) => (
  <TouchableOpacity style={styles.actionRow} activeOpacity={0.8} onPress={onPress}>
    <View style={[styles.infoIcon, danger && styles.infoIconDanger]}>
      <Ionicons name={icon} size={16} color={danger ? '#DC2626' : Colors.primary} />
    </View>
    <View style={styles.flex}>
      <Text style={[styles.actionTitle, danger && styles.actionTitleDanger]}>{title}</Text>
      <Text style={styles.actionDescription} numberOfLines={1}>
        {description}
      </Text>
    </View>
    <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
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
  content: {
    paddingBottom: 28,
  },
  profileCard: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: Colors.border,
    marginHorizontal: 20,
    paddingVertical: 20,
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
    textAlign: 'center',
  },
  profileMeta: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 3,
    textAlign: 'center',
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
    backgroundColor: Colors.statusSuccessBg,
  },
  statusChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.statusSuccess,
  },
  loader: {
    marginTop: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 20,
    marginBottom: 10,
    paddingHorizontal: 20,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  sectionTitleStandalone: {
    marginTop: 20,
    marginBottom: 10,
    paddingHorizontal: 20,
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
    marginHorizontal: 20,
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
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  actionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  actionTitleDanger: {
    color: '#DC2626',
  },
  actionDescription: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 3,
  },
  footerNote: {
    fontSize: 11,
    color: Colors.textMuted,
    textAlign: 'center',
    marginTop: 24,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  modalCard: {
    width: '100%',
    maxHeight: '90%',
    flexGrow: 0,
    alignSelf: 'center',
    backgroundColor: Colors.surface,
    borderRadius: 18,
    overflow: 'hidden',
  },
  modalCardContent: {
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
  centerText: {
    textAlign: 'center',
  },
  verifiedEmail: {
    color: Colors.textSecondary,
    fontSize: 12,
    lineHeight: 18,
  },
  modalFields: {
    gap: 14,
    marginTop: 16,
  },
  modalFieldsCompact: {
    gap: 8,
  },
  inlineAction: {
    alignSelf: 'flex-start',
    marginTop: -7,
    paddingVertical: 2,
  },
  inlineActionText: {
    color: Colors.primary,
    fontSize: 12,
    fontWeight: '600',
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
  primaryBtnWide: {
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: Colors.primary,
    marginTop: 18,
  },
  cancelBtnWide: {
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    marginTop: 6,
  },
  dangerBtnWide: {
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#DC2626',
    marginTop: 10,
  },
  dangerBtnText: {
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
    marginBottom: 12,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 10,
    marginTop: 12,
  },
  errorText: {
    flex: 1,
    fontSize: 11,
    color: '#DC2626',
    lineHeight: 16,
  },
  profileErrorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginTop: 2,
  },
  profileErrorText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: '#DC2626',
    lineHeight: 17,
  },
});
