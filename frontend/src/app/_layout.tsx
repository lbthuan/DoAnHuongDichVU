import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { AppProvider } from '../context/AppContext';
import { ToastProvider } from '../context/ToastContext';

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ToastProvider>
          <AppProvider>
          <StatusBar style="dark" />
          {/* Mặc định là màn thường (card); các màn dưới đây tự đặt presentation: 'modal'. */}
          <Stack screenOptions={{ headerShown: false, presentation: 'card' }}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="login" options={{ headerShown: false }} />
            <Stack.Screen
              name="add-staff"
              options={{ headerShown: false, presentation: 'modal' }}
            />
            <Stack.Screen
              name="create-transfer"
              options={{ headerShown: false, presentation: 'modal' }}
            />
            <Stack.Screen
              name="price-adjust"
              options={{ headerShown: false, presentation: 'modal' }}
            />
            {/* Màn Nhập hàng mở toàn màn hình (không dùng modal để tránh hở khoảng trống trên). */}
            <Stack.Screen
              name="purchase"
              options={{ headerShown: false, presentation: 'card' }}
            />
            <Stack.Screen name="purchase-receipt" options={{ headerShown: false }} />
            <Stack.Screen name="purchase-history" options={{ headerShown: false }} />
            <Stack.Screen name="purchase-drafts" options={{ headerShown: false }} />
            <Stack.Screen
              name="cancel-expired-product"
              options={{ headerShown: false, presentation: 'modal' }}
            />
            <Stack.Screen name="disposal-history" options={{ headerShown: false }} />
            <Stack.Screen name="disposal-drafts" options={{ headerShown: false }} />
            <Stack.Screen name="disposal-evidence" options={{ headerShown: false }} />
            <Stack.Screen name="staff-detail" options={{ headerShown: false }} />
            <Stack.Screen name="notifications" options={{ headerShown: false }} />
            <Stack.Screen
              name="staff-permissions"
              options={{ headerShown: false, presentation: 'modal' }}
            />
          </Stack>
          </AppProvider>
        </ToastProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
