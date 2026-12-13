import React, { useEffect, useRef, useState } from 'react';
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
 *
 * Ghi chú kỹ thuật: Animated.Value và bộ xử lý cử chỉ chỉ được tạo MỘT LẦN cho mỗi lần
 * mount (Animated.Value trong useState lazy init, gesture dựng trong useEffect), nên mỗi
 * lần render không tạo lại object và không đọc ref trong lúc render.
 */
export const ImageViewerModal: React.FC<ImageViewerModalProps> = ({
  visible,
  uri,
  title,
  onClose,
}) => {
  const { width, height } = useWindowDimensions();

  const [animated] = useState(() => ({
    scale: new Animated.Value(1),
    translateX: new Animated.Value(0),
    translateY: new Animated.Value(0),
  }));
  const { scale, translateX, translateY } = animated;

  /** Trạng thái cử chỉ: đổi liên tục khi kéo/chụm nên giữ ngoài state để không re-render. */
  const gestureState = useRef({
    scale: 1,
    startScale: 1,
    startX: 0,
    startY: 0,
    offsetX: 0,
    offsetY: 0,
  });

  /** Hàm reset do effect dựng cử chỉ tạo ra, để effect "mở modal" gọi lại. */
  const resetRef = useRef<() => void>(() => undefined);
  const [composedGesture, setComposedGesture] = useState<ReturnType<typeof Gesture.Race> | null>(
    null
  );

  useEffect(() => {
    const state = gestureState.current;

    const reset = () => {
      state.scale = 1;
      state.offsetX = 0;
      state.offsetY = 0;
      scale.setValue(1);
      translateX.setValue(0);
      translateY.setValue(0);
    };
    resetRef.current = reset;

    const clampOffset = (value: number, max: number) => Math.min(max, Math.max(-max, value));

    const pinch = Gesture.Pinch()
      .runOnJS(true)
      .onStart(() => {
        state.startScale = state.scale;
      })
      .onUpdate((event) => {
        const next = Math.min(MAX_SCALE, Math.max(1, state.startScale * event.scale));
        state.scale = next;
        scale.setValue(next);
      })
      .onEnd(() => {
        if (state.scale <= 1.05) reset();
      });

    const pan = Gesture.Pan()
      .runOnJS(true)
      .onStart(() => {
        state.startX = state.offsetX;
        state.startY = state.offsetY;
      })
      .onUpdate((event) => {
        if (state.scale <= 1) return;
        const maxX = ((state.scale - 1) * width) / 2;
        const maxY = ((state.scale - 1) * height) / 2;
        state.offsetX = clampOffset(state.startX + event.translationX, maxX);
        state.offsetY = clampOffset(state.startY + event.translationY, maxY);
        translateX.setValue(state.offsetX);
        translateY.setValue(state.offsetY);
      });

    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .runOnJS(true)
      .onEnd(() => {
        if (state.scale > 1) {
          reset();
        } else {
          state.scale = 2;
          scale.setValue(2);
        }
      });

    setComposedGesture(Gesture.Race(doubleTap, Gesture.Simultaneous(pinch, pan)));

    return () => {
      resetRef.current = () => undefined;
    };
  }, [scale, translateX, translateY, width, height]);

  // Mỗi lần mở ảnh: đưa ảnh về trạng thái chưa phóng to.
  useEffect(() => {
    if (!visible) return;
    resetRef.current();
  }, [visible]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <GestureHandlerRootView style={styles.root}>
        <View style={styles.backdrop}>
          {composedGesture && (
            <GestureDetector gesture={composedGesture}>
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
          )}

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
