import React, { useCallback, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../constants/Colors';
import { EmptyState } from '../components/common/EmptyState';
import { inventoryService } from '../services/api/inventoryService';
import type { DisposalEvidence } from '../services/api/inventoryService';
import { formatDateTime } from '../utils/format';

/** Ảnh minh chứng của một phiếu hủy hàng hết hạn. */
export default function DisposalEvidenceScreen() {
  const { id = '', code = '' } = useLocalSearchParams<{ id: string; code?: string }>();
  const [files, setFiles] = useState<DisposalEvidence[]>([]);
  const [loading, setLoading] = useState(true);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void (async () => {
        try {
          const rows = await inventoryService.getDisposalEvidence(id);
          if (active) setFiles(rows);
        } catch {
          // Không tải được ảnh: hiển thị trạng thái trống.
        } finally {
          if (active) setLoading(false);
        }
      })();
      return () => {
        active = false;
      };
    }, [id])
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} activeOpacity={0.7} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={22} color={Colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.headerText}>
          <Text style={styles.headerTitle}>Ảnh minh chứng</Text>
          <Text style={styles.headerSubtitle}>{code || id} · {files.length} ảnh</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {files.length === 0 ? (
          <EmptyState
            icon="images-outline"
            title={loading ? 'Đang tải ảnh…' : 'Không có ảnh minh chứng'}
            description={loading ? undefined : 'Phiếu này không lưu ảnh hoặc ảnh không tải được.'}
          />
        ) : (
          files.map((file) => (
            <View key={file.id} style={styles.card}>
              <Image
                source={{ uri: `data:${file.mimeType};base64,${file.dataBase64}` }}
                style={styles.image}
                resizeMode="cover"
              />
              <Text style={styles.fileName}>{file.fileName}</Text>
              <Text style={styles.meta}>{formatDateTime(file.createdAt)}</Text>
            </View>
          ))
        )}
        <View style={styles.bottomSpacer} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, marginLeft: 4 },
  headerTitle: { fontSize: 21, fontWeight: '800', color: Colors.textPrimary, letterSpacing: -0.4 },
  headerSubtitle: { fontSize: 12, color: Colors.textSecondary, marginTop: 2 },
  content: { paddingHorizontal: 16 },
  card: { backgroundColor: Colors.surface, borderRadius: 16, borderWidth: 1, borderColor: Colors.border, padding: 10, marginBottom: 10 },
  image: { width: '100%', height: 240, borderRadius: 12, backgroundColor: '#EEF2EE' },
  fileName: { fontSize: 12, fontWeight: '700', color: Colors.textPrimary, marginTop: 8 },
  meta: { fontSize: 11, color: Colors.textSecondary, marginTop: 2 },
  bottomSpacer: { height: 12 },
});
