import React, { useEffect, useRef } from 'react';
import {
  BarcodeScanningResult,
  CameraView,
  useCameraPermissions,
} from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Colors } from '../../constants/Colors';

interface BarcodeScannerModalProps {
  visible: boolean;
  onClose: () => void;
  onScanned: (barcode: string) => void;
  onCameraError: (message: string) => void;
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  visible,
  onClose,
  onScanned,
  onCameraError,
}) => {
  const [permission] = useCameraPermissions();
  const handledRef = useRef(false);

  useEffect(() => {
    if (visible) handledRef.current = false;
  }, [visible]);

  const handleScan = ({ data }: BarcodeScanningResult) => {
    if (handledRef.current || !data.trim()) return;
    handledRef.current = true;
    onScanned(data);
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.container}>
        {permission?.granted ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{
              barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39'],
            }}
            onBarcodeScanned={handleScan}
            onMountError={(event) => onCameraError(event.message)}
          />
        ) : (
          <View style={styles.cameraFallback}>
            <Ionicons name="camera-outline" size={42} color="#FFFFFF" />
            <Text style={styles.hint}>Không thể khởi động camera.</Text>
          </View>
        )}

        <View style={styles.header}>
          <TouchableOpacity style={styles.closeButton} onPress={onClose} activeOpacity={0.8}>
            <Ionicons name="close" size={24} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.title}>Quét mã vạch sản phẩm</Text>
          <View style={styles.closeButtonPlaceholder} />
        </View>

        <View style={styles.guide}>
          <View style={styles.scanFrame} />
          <Text style={styles.hint}>Đưa mã vạch vào khung để quét</Text>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000000' },
  cameraFallback: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    position: 'absolute',
    top: 54,
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  closeButton: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.48)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeButtonPlaceholder: { width: 42, height: 42 },
  title: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  guide: {
    position: 'absolute',
    top: '36%',
    left: 0,
    right: 0,
    alignItems: 'center',
    gap: 18,
  },
  scanFrame: {
    width: '82%',
    height: 170,
    borderColor: Colors.primary,
    borderWidth: 3,
    borderRadius: 18,
    backgroundColor: 'transparent',
  },
  hint: {
    color: '#FFFFFF',
    fontSize: 14,
    textAlign: 'center',
    backgroundColor: 'rgba(0,0,0,0.48)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    overflow: 'hidden',
  },
});
