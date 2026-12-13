import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';

interface ImageViewerModalProps {
  visible: boolean;
  uri?: string | null;
  title?: string;
  onClose: () => void;
}

const MAX_SCALE = 4;

/**
 * Xem ảnh toàn màn hình: chụm 2 ngón để phóng to, kéo để di chuyển khi đã phóng to,
 * bấm 2 lần để phóng to / thu về.
 */
export const ImageViewerModal: React.FC<ImageViewerModalProps> = ({
  visible,
  uri,
  title,
  onClose,
}) => {
  const { width, height } = useWindowDimensions();
  const scale = useRef(new Animated.Value(1)).current;
  const translateX = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(0)).current;
  const scaleValue = useRef(1);
  const startScale = useRef(1);
  const startX = useRef(0);
  const startY = useRef(0);
  const offsetX = useRef(0);
  const offsetY = useRef(0);

  const reset = () => {
    scaleValue.current = 1;
    offsetX.current = 0;
    offsetY.current = 0;
    scale.setValue(1);
    translateX.setValue(0);
    translateY.setValue(0);
  };

  useEffect(() => {
    if (visible) reset();
  }, [visible]);

  const clampOffset = (value: number, max: number) => Math.min(max, Math.max(-max, value));

  const pinch = Gesture.Pinch()
    .runOnJS(true)
    .onStart(() => {
      startScale.current = scaleValue.current;
    })
    .onUpdate((event) => {
      const next = Math.min(MAX_SCALE, Math.max(1, startScale.current * event.scale));
      scaleValue.current = next;
      scale.setValue(next);
    })
    .onEnd(() => {
      if (scaleValue.current <= 1.05) {
        reset();
      }
    });

  const pan = Gesture.Pan()
    .runOnJS(true)
    .onStart(() => {
      startX.current = offsetX.current;
      startY.current = offsetY.current;
    })
    .onUpdate((event) => {
      if (scaleValue.current <= 1) return;
      const maxX = ((scaleValue.current - 1) * width) / 2;
      const maxY = ((scaleValue.current - 1) * height) / 2;
      offsetX.current = clampOffset(startX.current + event.translationX, maxX);
      offsetY.current = clampOffset(startY.current + event.translationY, maxY);
      translateX.setValue(offsetX.current);
      translateY.setValue(offsetY.current);
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .runOnJS(true)
    .onEnd(() => {
      if (scaleValue.current > 1) {
        reset();
      } else {
        scaleValue.current = 2;
        scale.setValue(2);
      }
    });

  const gesture = Gesture.Race(doubleTap, Gesture.Simultaneous(pinch, pan));

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <GestureHandlerRootView style={styles.root}>
      <View style={styles.backdrop}>
        <GestureDetector gesture={gesture}>
          <View style={styles.stage}>
            {!!uri && (
              <Animated.Image
                source={{ uri }}
                style={[
                  styles.image,
                  { transform: [{ translateX }, { translateY }, { scale }] },
                ]}
                resizeMode="contain"
              />
            )}
          </View>
        </GestureDetector>

        <View style={styles.topBar} pointerEvents="box-none">
          <TouchableOpacity
            style={styles.closeBtn}
            activeOpacity={0.8}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Đóng ảnh"
          >
            <Ionicons name="close" size={24} color="#FFFFFF" />
          </TouchableOpacity>
          {!!title && (
            <Text style={styles.title} numberOfLines={1}>
              {title}
            </Text>
          )}
        </View>

        <Text style={styles.hint}>Chụm 2 ngón hoặc bấm 2 lần để phóng to</Text>
      </View>
      </GestureHandlerRootView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.94)' },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  image: { width: '100%', height: '100%' },
  topBar: {
    position: 'absolute',
    top: 48,
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
  },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  title: { flex: 1, marginLeft: 12, color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
  hint: {
    position: 'absolute',
    bottom: 40,
    alignSelf: 'center',
    color: 'rgba(255, 255, 255, 0.7)',
    fontSize: 12,
  },
});
