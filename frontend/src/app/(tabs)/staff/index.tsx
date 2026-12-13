import React, { useCallback, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../../constants/Colors';
import { useApp } from '../../../context/AppContext';
import { useToast } from '../../../context/ToastContext';
import { Staff, StaffStatus } from '../../../types';
import { ScreenHeader } from '../../../components/common/ScreenHeader';
import { NotificationBell } from '../../../components/common/NotificationBell';
import { InlineBranchPicker } from '../../../components/common/InlineBranchPicker';
import { FilterChips } from '../../../components/common/FilterChips';
import { EmptyState } from '../../../components/common/EmptyState';
import { StaffStatsRow } from '../../../components/staff/StaffStatsRow';
import { StaffCard } from '../../../components/staff/StaffCard';
import { RolePermissionCard } from '../../../components/staff/RolePermissionCard';

type StaffFilter = 'ALL' | StaffStatus;

const normalize = (value: string): string => value.replace(/\s+/g, '').toLowerCase();

export default function StaffScreen() {
  const { currentBranch, allBranches, currentUser, staff, refreshAll, can } = useApp();
  const { showError } = useToast();
  const [filter, setFilter] = useState<StaffFilter>('ALL');
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [showActiveOnly, setShowActiveOnly] = useState(false);
  const scrollRef = useRef<React.ElementRef<typeof ScrollView>>(null);
  const staffListOffset = useRef(0);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refreshAll();
    } finally {
      setRefreshing(false);
    }
  }, [refreshAll]);

  useFocusEffect(
    useCallback(() => {
      void refreshAll();
    }, [refreshAll])
  );

  const branchStaff = useMemo(
    () =>
      staff.filter((member) =>
        (member.branchIds?.length ? member.branchIds : [member.branchId]).includes(currentBranch.id)
      ),
    [staff, currentBranch.id]
  );

  const activeCount = branchStaff.filter((staff) => staff.status === 'ACTIVE').length;
  const lockedCount = branchStaff.filter((staff) => staff.status === 'LOCKED').length;
  const activeStaffCount = branchStaff.filter((member) => member.isActive).length;
  const currentUserIsStaff = staff.some((member) => member.id === currentUser.id);
  const currentUserRole =
    currentUser.staffRole ??
    (currentUser.role === 'ADMIN'
      ? 'Quản trị viên'
      : currentUser.role === 'MANAGER'
        ? 'Quản lý chi nhánh'
        : 'Nhân viên');

  const filterOptions = useMemo(
    () => [
      { key: 'ALL' as const, label: `Tất cả (${branchStaff.length})` },
      { key: 'ACTIVE' as const, label: `Chưa khoá (${activeCount})` },
      { key: 'LOCKED' as const, label: `Đã khoá (${lockedCount})` },
    ],
    [branchStaff.length, activeCount, lockedCount]
  );

  const visibleStaff = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const normalizedKeyword = normalize(query);

    return branchStaff
      .filter((member) => !showActiveOnly || member.isActive)
      .filter((staff) => filter === 'ALL' || staff.status === filter)
      .filter((staff) => {
        if (!keyword) return true;
        return (
          staff.name.toLowerCase().includes(keyword) ||
          staff.code.toLowerCase().includes(keyword) ||
          staff.email.toLowerCase().includes(keyword) ||
          normalize(staff.phone).includes(normalizedKeyword)
        );
      });
  }, [branchStaff, filter, query, showActiveOnly]);

  const branchNamesFor = (member: Staff) =>
    (member.branchIds?.length ? member.branchIds : [member.branchId])
      .map((branchId) => allBranches.find((branch) => branch.id === branchId)?.name)
      .filter((name): name is string => !!name);

  const toggleActiveStaffList = () => {
    setShowActiveOnly((current) => !current);
    requestAnimationFrame(() =>
      scrollRef.current?.scrollTo({ y: Math.max(staffListOffset.current - 16, 0), animated: true })
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        ref={scrollRef}
        style={styles.container}
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={Colors.primary}
            colors={[Colors.primary]}
          />
        }
      >
        <ScreenHeader
          eyebrow="QUẢN LÝ CỬA HÀNG"
          title="Nhân viên"
          subtitleNode={<InlineBranchPicker />}
          right={
            <View style={styles.headerActions}>
            <NotificationBell />
            <TouchableOpacity
              style={[styles.addBtn, !can('staff') && styles.addBtnDisabled]}
              activeOpacity={0.85}
              accessibilityState={{ disabled: !can('staff') }}
              onPress={() => {
                if (!can('staff')) {
                  showError(undefined, 'Chỉ Quản lý chi nhánh hoặc Admin được thêm nhân viên.');
                  return;
                }
                router.push('/add-staff' as any);
              }}
            >
              <Ionicons name="add" size={24} color="#FFFFFF" />
            </TouchableOpacity>
            </View>
          }
        />

        {!currentUserIsStaff && (
          <View style={styles.currentAccountCard}>
            <View style={styles.currentAccountIcon}>
              <Ionicons name="person-outline" size={20} color={Colors.primary} />
            </View>
            <View style={styles.currentAccountInfo}>
              <Text style={styles.currentAccountLabel}>TÀI KHOẢN ĐANG ĐĂNG NHẬP</Text>
              <Text style={styles.currentAccountName} numberOfLines={1}>
                {currentUser.name}
              </Text>
              <Text style={styles.currentAccountMeta} numberOfLines={1}>
                {currentUser.email} · {currentUserRole}
              </Text>
            </View>
          </View>
        )}

        <StaffStatsRow
          total={branchStaff.length}
          locked={lockedCount}
          activeCount={activeStaffCount}
          onActivePress={toggleActiveStaffList}
          activeSelected={showActiveOnly}
        />

        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color={Colors.textMuted} />
          <TextInput
            style={styles.searchInput}
            placeholder="Tìm tên, số điện thoại, email"
            placeholderTextColor={Colors.textMuted}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
          />
        </View>

        <FilterChips
          options={filterOptions}
          selected={filter}
          onSelect={setFilter}
          variant="solid"
        />

        <View
          style={styles.sectionHeader}
          onLayout={(event) => {
            staffListOffset.current = event.nativeEvent.layout.y;
          }}
        >
          <Text style={styles.sectionTitle}>
            {showActiveOnly ? 'Nhân viên đang hoạt động' : 'Đội ngũ của bạn'}
          </Text>
          <Text style={styles.sectionCount}>{visibleStaff.length} nhân viên</Text>
        </View>
        {showActiveOnly && (
          <Text style={styles.shiftLocationNote}>
            Chi nhánh hiển thị là nơi nhân viên được phân công.
          </Text>
        )}

        {visibleStaff.length === 0 ? (
          <EmptyState
            icon="people-outline"
            title="Không tìm thấy nhân viên"
            description="Thử từ khoá khác hoặc bỏ bộ lọc trạng thái."
          />
        ) : (
          visibleStaff.map((member) => (
            <StaffCard
              key={member.id}
              staff={member}
              isCurrentUser={member.id === currentUser.id}
              branchNames={showActiveOnly ? branchNamesFor(member) : undefined}
              onPress={() => router.push(`/staff-detail?id=${member.id}` as any)}
            />
          ))
        )}

        <View style={styles.bottomSpacer} />
      </ScrollView>

      {/* Ghim cố định ở đáy màn hình, không trôi theo danh sách */}
      <View style={styles.footer}>
        <RolePermissionCard />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  container: {
    flex: 1,
  },
  contentContainer: {
    paddingBottom: 20,
  },
  addBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtnDisabled: {
    opacity: 0.35,
  },
  currentAccountCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 20,
    marginBottom: 16,
    padding: 14,
    backgroundColor: Colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  currentAccountIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.primaryLight,
  },
  currentAccountInfo: {
    flex: 1,
  },
  currentAccountLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: Colors.primary,
    marginBottom: 3,
  },
  currentAccountName: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  currentAccountMeta: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.surface,
    marginHorizontal: 20,
    marginBottom: 14,
    paddingHorizontal: 14,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: Colors.textPrimary,
    paddingVertical: 0,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    marginTop: 4,
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.textPrimary,
  },
  sectionCount: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  shiftLocationNote: {
    marginHorizontal: 20,
    marginTop: -4,
    marginBottom: 12,
    color: Colors.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  bottomSpacer: {
    height: 16,
  },
  footer: {
    backgroundColor: Colors.background,
    paddingTop: 4,
    paddingBottom: 10,
  },
});
