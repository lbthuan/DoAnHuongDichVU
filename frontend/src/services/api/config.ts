/**
 * Cấu hình URL theo kiến trúc SOA:
 * - Mặc định đi qua API Gateway (`EXPO_PUBLIC_API_URL`)
 * - Có thể cấu hình riêng từng service qua biến môi trường EXPO_PUBLIC_*_SERVICE_URL
 * - Khi chưa cấu hình URL (chưa bật backend), `USE_MOCK` tự động bật để app dùng mockData
 */
import Constants from 'expo-constants';

const configuredGatewayUrl = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '') ?? '';
const metroHostUri = Constants.expoConfig?.hostUri;
const metroHost = metroHostUri ? new URL(`http://${metroHostUri}`).hostname : '';
const developmentGatewayUrl = __DEV__ && metroHost ? `http://${metroHost}:5000` : '';
const GATEWAY_URL = configuredGatewayUrl || developmentGatewayUrl;

export const SERVICE_URLS = {
  AUTH: process.env.EXPO_PUBLIC_AUTH_SERVICE_URL?.replace(/\/+$/, '') || GATEWAY_URL,
  DASHBOARD: process.env.EXPO_PUBLIC_REPORT_SERVICE_URL?.replace(/\/+$/, '') || GATEWAY_URL,
  ORDERS: process.env.EXPO_PUBLIC_ORDER_SERVICE_URL?.replace(/\/+$/, '') || GATEWAY_URL,
  CATALOG: process.env.EXPO_PUBLIC_CATALOG_SERVICE_URL?.replace(/\/+$/, '') || GATEWAY_URL,
  INVENTORY: process.env.EXPO_PUBLIC_INVENTORY_SERVICE_URL?.replace(/\/+$/, '') || GATEWAY_URL,
  STAFF: process.env.EXPO_PUBLIC_STAFF_SERVICE_URL?.replace(/\/+$/, '') || GATEWAY_URL,
  NOTIFICATIONS: GATEWAY_URL,
};

export const USE_MOCK = !GATEWAY_URL && !Object.values(SERVICE_URLS).some(Boolean);

if (USE_MOCK && !__DEV__) {
  throw new Error('Thiếu EXPO_PUBLIC_API_URL: không thể chạy bản production bằng dữ liệu giả.');
}
if (USE_MOCK && __DEV__) {
  console.warn('[StoreOps] EXPO_PUBLIC_API_URL chưa cấu hình; ứng dụng đang dùng dữ liệu mẫu.');
}

export const API_TIMEOUT_MS = 15_000;
