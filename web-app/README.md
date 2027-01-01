# Web Application — POS Bán Hàng & Khuyến Mãi (`web-app/`)

Ứng dụng Web độc lập (React + TypeScript + Vite), tách biệt hoàn toàn khỏi thư mục `frontend/` (Expo Mobile App), giao tiếp duy nhất qua **API Gateway cổng `5000` (`/api/v1/*`)**.

## Chạy ứng dụng

```bash
# 1. Chạy Backend SOA (Gateway :5000 + 7 microservices :5001–5007)
cd ../backend
npm install
npm run db:init
npm start

# 2. (Tuỳ chọn) Bật RabbitMQ qua Docker cho hàng đợi sự kiện order.completed
docker compose -f docker-compose.rabbitmq.yml up -d

# 3. Chạy Web POS (mặc định http://localhost:5173)
cd ../web-app
npm install
npm run dev
```

## Cấu trúc module (chuẩn bị sẵn để ghép phần Bạn B)

- `src/features/pos/` *(Bạn A — Đã hoàn thành)*:
  - `LoginPage.tsx` (`/login`): Đăng nhập ca bán hàng, chọn nhanh tài khoản demo.
  - `PosPage.tsx` (`/pos`): Quét barcode/SKU (`F2`), tra cứu/tạo khách hàng & đổi điểm (`F4`), áp voucher/khuyến mãi, tính tiền tạm từ server (`/api/v1/orders/preview`), thanh toán chống bấm đúp bằng `Idempotency-Key` (`F9`), xem đơn gần đây & hủy đơn hoàn kho.
  - `ReceiptPage.tsx` (`/pos/receipt/:orderId`): Mẫu in hóa đơn nhiệt khổ 80mm (`Ctrl + P`).
- `src/context/AuthContext.tsx`: Quản lý phiên làm việc và tự động gửi **Heartbeat mỗi 5 phút** (`POST /api/v1/auth/heartbeat`).
- Vị trí chờ tích hợp cho **Bạn B**: `src/features/admin/` (`/admin/*`) và `src/features/inventory/` (`/catalog-inventory/*`).
