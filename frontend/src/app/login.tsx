import React, { useState } from "react";
import {
  ActivityIndicator,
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
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Redirect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Colors } from "../constants/Colors";
import { useApp } from "../context/AppContext";
import { authService, USE_MOCK } from "../services/api";
import { FormField } from "../components/staff/FormField";

export default function LoginScreen() {
  const { login, isAuthenticated } = useApp();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [showForgotLink, setShowForgotLink] = useState(false);

  const [forgotVisible, setForgotVisible] = useState(false);
  const [forgotStep, setForgotStep] = useState<"email" | "reset">("email");
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotCode, setForgotCode] = useState("");
  const [forgotPassword, setForgotPassword] = useState("");
  const [forgotConfirm, setForgotConfirm] = useState("");
  const [forgotError, setForgotError] = useState("");
  const [forgotSending, setForgotSending] = useState(false);
  const [forgotSaving, setForgotSaving] = useState(false);

  const canSubmit =
    email.trim().length > 0 && password.length >= 6 && !submitting;

  const handleLogin = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setErrorText(null);
    setShowForgotLink(false);
    try {
      await login(email.trim(), password);
    } catch (error) {
      setErrorText(
        error instanceof Error ? error.message : "Đăng nhập thất bại.",
      );
      setShowForgotLink(true);
    } finally {
      setSubmitting(false);
    }
  };

  const openForgot = () => {
    setForgotStep("email");
    setForgotEmail(email.trim());
    setForgotCode("");
    setForgotPassword("");
    setForgotConfirm("");
    setForgotError("");
    setForgotVisible(true);
  };

  const sendForgotCode = async () => {
    const normalizedEmail = forgotEmail.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalizedEmail)) {
      setForgotError("Vui lòng nhập địa chỉ email hợp lệ.");
      return;
    }
    setForgotError("");
    setForgotSending(true);
    try {
      await authService.requestForgotPasswordCode(normalizedEmail);
      setForgotEmail(normalizedEmail);
      setForgotStep("reset");
    } catch (error) {
      setForgotError(
        error instanceof Error ? error.message : "Không thể gửi mã xác minh.",
      );
    } finally {
      setForgotSending(false);
    }
  };

  const submitForgot = async () => {
    if (!/^\d{6}$/.test(forgotCode.trim())) {
      setForgotError("Vui lòng nhập mã xác minh gồm 6 chữ số.");
      return;
    }
    if (forgotPassword.length < 6) {
      setForgotError("Mật khẩu mới phải có ít nhất 6 ký tự.");
      return;
    }
    if (forgotPassword !== forgotConfirm) {
      setForgotError("Mật khẩu xác nhận không khớp.");
      return;
    }
    setForgotError("");
    setForgotSaving(true);
    try {
      await authService.resetForgotPassword({
        email: forgotEmail.trim().toLowerCase(),
        verificationCode: forgotCode.trim(),
        newPassword: forgotPassword,
      });
      setForgotVisible(false);
      Alert.alert(
        "Thành công",
        "Mật khẩu đã được đặt lại. Vui lòng đăng nhập.",
      );
    } catch (error) {
      setForgotError(
        error instanceof Error ? error.message : "Không thể đặt lại mật khẩu.",
      );
    } finally {
      setForgotSaving(false);
    }
  };

  // Đã có phiên (ví dụ quay lại màn này bằng nút Back) thì vào thẳng ứng dụng.
  if (isAuthenticated) {
    return <Redirect href="/(tabs)" />;
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.brandBox}>
            <View style={styles.logoCircle}>
              <Ionicons name="storefront" size={32} color="#FFFFFF" />
            </View>
            <Text style={styles.eyebrow}>STORE MANAGER</Text>
            <Text style={styles.title}>Đăng nhập hệ thống</Text>
            <Text style={styles.subtitle}>
              Dành cho toàn bộ nhân viên: bán hàng, kho hàng và quản lý chi
              nhánh
            </Text>
          </View>

          <View style={styles.card}>
            {!!errorText && (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle" size={18} color="#991B1B" />
                <View style={styles.errorContent}>
                  <Text style={styles.errorText}>{errorText}</Text>
                  {showForgotLink && (
                    <TouchableOpacity
                      style={styles.forgotLink}
                      activeOpacity={0.7}
                      onPress={openForgot}
                    >
                      <Text style={styles.forgotLinkText}>Quên mật khẩu?</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            )}

            <Text style={styles.label}>Email đăng nhập</Text>
            <View style={styles.inputBox}>
              <Ionicons
                name="mail-outline"
                size={18}
                color={Colors.textMuted}
              />
              <TextInput
                style={styles.input}
                value={email}
                onChangeText={setEmail}
                placeholder="nhanvien@cuahang.vn"
                placeholderTextColor={Colors.textMuted}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>

            <Text style={[styles.label, styles.labelSpaced]}>Mật khẩu</Text>
            <View style={styles.inputBox}>
              <Ionicons
                name="lock-closed-outline"
                size={18}
                color={Colors.textMuted}
              />
              <TextInput
                style={styles.input}
                value={password}
                onChangeText={setPassword}
                placeholder="Tối thiểu 6 ký tự"
                placeholderTextColor={Colors.textMuted}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
              />
              <TouchableOpacity
                hitSlop={8}
                onPress={() => setShowPassword((prev) => !prev)}
              >
                <Ionicons
                  name={showPassword ? "eye-off-outline" : "eye-outline"}
                  size={18}
                  color={Colors.textMuted}
                />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Đăng nhập"
              accessibilityState={{ disabled: !canSubmit, busy: submitting }}
              style={[styles.submitBtn, !canSubmit && styles.submitBtnDisabled]}
              activeOpacity={0.85}
              disabled={!canSubmit}
              onPress={handleLogin}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.submitText}>Đăng nhập</Text>
              )}
            </TouchableOpacity>

            <Text style={styles.loginHint}>
              Đăng nhập bằng tài khoản đã được cấp
            </Text>

            {USE_MOCK && (
              <View style={styles.demoRow}>
                <TouchableOpacity
                  style={styles.demoBtn}
                  onPress={() => {
                    setEmail("admin@storeops.vn");
                    setPassword("123456");
                  }}
                >
                  <Text style={styles.demoBtnText}>Dùng tài khoản Admin</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.demoBtn}
                  onPress={() => {
                    setEmail("manager@storeops.vn");
                    setPassword("123456");
                  }}
                >
                  <Text style={styles.demoBtnText}>Dùng tài khoản Manager</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal
        visible={forgotVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setForgotVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <ScrollView
            style={styles.modalCard}
            contentContainerStyle={styles.modalCardContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Quên mật khẩu</Text>
              <TouchableOpacity
                onPress={() => setForgotVisible(false)}
                hitSlop={8}
              >
                <Ionicons name="close" size={22} color={Colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <Text style={styles.modalDescription}>
              {forgotStep === "email"
                ? "Nhập email tài khoản để nhận mã xác minh."
                : `Nhập mã đã gửi tới ${forgotEmail} và mật khẩu mới.`}
            </Text>

            <View style={styles.modalFields}>
              {forgotStep === "email" ? (
                <FormField
                  label="Email tài khoản"
                  required
                  value={forgotEmail}
                  onChangeText={(text) => {
                    setForgotEmail(text);
                    setForgotError("");
                  }}
                  placeholder="email@cuahang.vn"
                  keyboardType="email-address"
                  autoCapitalize="none"
                />
              ) : (
                <>
                  <FormField
                    label="Mã xác minh"
                    required
                    value={forgotCode}
                    onChangeText={(text) => {
                      setForgotCode(text.replace(/\D/g, "").slice(0, 6));
                      setForgotError("");
                    }}
                    placeholder="Nhập mã 6 chữ số"
                    keyboardType="number-pad"
                    maxLength={6}
                  />
                  <TouchableOpacity
                    style={styles.resendBtn}
                    activeOpacity={0.7}
                    disabled={forgotSending}
                    onPress={() => void sendForgotCode()}
                  >
                    <Text style={styles.resendText}>
                      {forgotSending ? "Đang gửi…" : "Gửi lại mã"}
                    </Text>
                  </TouchableOpacity>
                  <FormField
                    label="Mật khẩu mới"
                    required
                    isPassword
                    value={forgotPassword}
                    onChangeText={(text) => {
                      setForgotPassword(text);
                      setForgotError("");
                    }}
                    placeholder="Ít nhất 6 ký tự"
                  />
                  <FormField
                    label="Xác nhận mật khẩu mới"
                    required
                    isPassword
                    value={forgotConfirm}
                    onChangeText={(text) => {
                      setForgotConfirm(text);
                      setForgotError("");
                    }}
                    placeholder="Nhập lại mật khẩu mới"
                  />
                </>
              )}
            </View>

            {!!forgotError && (
              <View style={[styles.errorBox, styles.modalError]}>
                <Ionicons
                  name="alert-circle-outline"
                  size={16}
                  color="#991B1B"
                />
                <Text style={styles.errorText}>{forgotError}</Text>
              </View>
            )}

            {forgotStep === "email" ? (
              <TouchableOpacity
                style={[
                  styles.submitBtn,
                  styles.modalSubmit,
                  forgotSending && styles.submitBtnDisabled,
                ]}
                activeOpacity={0.85}
                disabled={forgotSending}
                onPress={() => void sendForgotCode()}
              >
                <Text style={styles.submitText}>
                  {forgotSending ? "Đang gửi mã…" : "Gửi mã xác minh"}
                </Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[
                  styles.submitBtn,
                  styles.modalSubmit,
                  forgotSaving && styles.submitBtnDisabled,
                ]}
                activeOpacity={0.85}
                disabled={forgotSaving}
                onPress={() => void submitForgot()}
              >
                <Text style={styles.submitText}>
                  {forgotSaving ? "Đang đặt lại…" : "Đặt lại mật khẩu"}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.modalCancelBtn}
              activeOpacity={0.7}
              onPress={() => setForgotVisible(false)}
            >
              <Text style={styles.modalCancelText}>Hủy</Text>
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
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
  scrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    padding: 24,
  },
  brandBox: {
    alignItems: "center",
    marginBottom: 28,
  },
  logoCircle: {
    width: 68,
    height: 68,
    borderRadius: 22,
    backgroundColor: Colors.primary,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.2,
    color: Colors.primary,
    marginBottom: 4,
  },
  title: {
    fontSize: 24,
    fontWeight: "800",
    color: Colors.textPrimary,
  },
  subtitle: {
    fontSize: 13,
    color: Colors.textSecondary,
    textAlign: "center",
    marginTop: 6,
    lineHeight: 18,
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FECACA",
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  errorContent: {
    flex: 1,
    gap: 6,
  },
  errorText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#991B1B",
  },
  label: {
    fontSize: 12,
    fontWeight: "600",
    color: Colors.textSecondary,
    marginBottom: 6,
  },
  labelSpaced: {
    marginTop: 14,
  },
  inputBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: "#F8FAFC",
    paddingHorizontal: 14,
  },
  input: {
    flex: 1,
    fontSize: 14,
    color: Colors.textPrimary,
    paddingVertical: 0,
  },
  submitBtn: {
    height: 50,
    borderRadius: 14,
    backgroundColor: Colors.primary,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 22,
  },
  submitBtnDisabled: {
    opacity: 0.45,
  },
  forgotLink: {
    alignSelf: "flex-start",
    marginTop: 2,
  },
  forgotLinkText: {
    fontSize: 12,
    fontWeight: "700",
    color: Colors.primary,
  },
  submitText: {
    fontSize: 15,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  loginHint: {
    fontSize: 11,
    lineHeight: 16,
    color: Colors.textMuted,
    textAlign: "center",
    marginTop: 14,
  },
  demoRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 14,
  },
  demoBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: Colors.primaryLight,
    alignItems: "center",
  },
  demoBtnText: {
    fontSize: 11,
    fontWeight: "700",
    color: Colors.primary,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "center",
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  modalCard: {
    width: "100%",
    maxHeight: "90%",
    flexGrow: 0,
    alignSelf: "center",
    backgroundColor: Colors.surface,
    borderRadius: 18,
  },
  modalCardContent: {
    padding: 20,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: Colors.textPrimary,
  },
  modalDescription: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 4,
    lineHeight: 17,
  },
  modalFields: {
    gap: 12,
    marginTop: 16,
  },
  resendBtn: {
    alignSelf: "flex-start",
    marginTop: -6,
    paddingVertical: 2,
  },
  resendText: {
    fontSize: 12,
    fontWeight: "600",
    color: Colors.primary,
  },
  modalError: {
    marginTop: 12,
    marginBottom: 0,
  },
  modalSubmit: {
    marginTop: 18,
  },
  modalCancelBtn: {
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 6,
  },
  modalCancelText: {
    fontSize: 14,
    fontWeight: "700",
    color: Colors.textSecondary,
  },
});
