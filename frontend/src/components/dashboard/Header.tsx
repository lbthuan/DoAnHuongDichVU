import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Colors } from '../../constants/Colors';
import { InlineBranchPicker } from '../common/InlineBranchPicker';
import { NotificationBell } from '../common/NotificationBell';

interface HeaderProps {
  branchId: string;
  showBranchPicker: boolean;
  isAdmin: boolean;
  onBranchSelect: (branchId: string) => void;
}

export const Header: React.FC<HeaderProps> = ({
  branchId,
  showBranchPicker,
  isAdmin,
  onBranchSelect,
}) => {
  return (
    <View style={styles.container}>
      <View style={styles.leftCol}>
        <Text style={styles.subTitle}>STORE MANAGER</Text>
        <Text style={styles.title}>Tổng quan</Text>
        {showBranchPicker && (
          <InlineBranchPicker
            value={branchId}
            onSelect={onBranchSelect}
            includeAll={isAdmin}
            allLabel="Tất cả chi nhánh"
          />
        )}
      </View>

      <NotificationBell />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 16,
  },
  leftCol: {
    flex: 1,
  },
  subTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textMuted,
    letterSpacing: 1,
    marginBottom: 2,
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    color: Colors.textPrimary,
    letterSpacing: -0.5,
  },
});
