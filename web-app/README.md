# Web Application — POS Bán Hàng & Quản Trị (`web-app/`)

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

# 3. Chạy Web (mặc định http://localhost:5173)
cd ../web-app
npm install
npm run dev
```

Cấu hình API trong `web-app/.env` (hoặc `.env.local`):

```ini
VITE_API_URL=http://localhost:5000
```

## Cấu trúc module

- `src/features/pos/` — Bán hàng POS & in hoá đơn:
  - `LoginPage.tsx` (`/login`): Đăng nhập ca bán hàng, chọn nhanh tài khoản demo.
  - `PosPage.tsx` (`/pos`): Quét barcode/SKU (`F2`), tra cứu/tạo khách hàng & đổi điểm (`F4`), áp voucher/khuyến mãi, tính tiền tạm từ server (`/api/v1/orders/preview`), thanh toán chống bấm đúp bằng `Idempotency-Key` (`F9`), xem đơn gần đây & hủy đơn hoàn kho.
  - `ReceiptPage.tsx` (`/pos/receipt/:orderId`): Mẫu in hóa đơn nhiệt khổ 80mm (`Ctrl + P`).
  - `NotificationsPage.tsx` (`/notifications`): Danh sách thông báo, đánh dấu đã đọc, xoá thông báo được chọn.
- `src/features/admin/` — Quản trị (`/admin/*`):
  - `StoresPage.tsx` (`/admin/stores`): Danh sách/thêm/sửa/xoá chi nhánh.
  - `PromotionsPage.tsx` (`/admin/promotions`): Quản lý khuyến mãi Loyalty.
  - `ReportsPage.tsx` (`/admin/reports`): Dashboard, doanh thu, top sản phẩm, so sánh chi nhánh.
  - `UsersPage.tsx` (`/admin/users`): Nhân viên, phân quyền, khoá/mở, đặt lại mật khẩu.
  - `InvoiceLogsPage.tsx` (`/admin/invoice-logs`): Log đồng bộ hoá đơn SOAP (xem XML).
- `src/features/inventory/` — Sản phẩm & kho (`/catalog-inventory/*`):
  - `ProductsPage.tsx` (`/catalog-inventory/products`): Danh mục sản phẩm, giá bán, ảnh.
  - `CategoriesPage.tsx` (`/catalog-inventory/categories`): Danh mục nhóm hàng.
  - `ImportsPage.tsx` (`/catalog-inventory/imports`): Phiếu nhập kho.
  - `TransfersPage.tsx` (`/catalog-inventory/transfers`): Duyệt/từ chối/nhận phiếu chuyển kho.
  - `AlertsPage.tsx` (`/catalog-inventory/alerts`): Cảnh báo tồn thấp.
  - `AuditsPage.tsx` (`/catalog-inventory/audits`): Kiểm kê kho.
  - `ExpiredDisposalsPage.tsx` (`/catalog-inventory/expired-disposals`): Huỷ hàng hết hạn kèm ảnh minh chứng.
- `src/context/AuthContext.tsx`: Quản lý phiên làm việc và tự động gửi **Heartbeat mỗi 5 phút** (`POST /api/v1/auth/heartbeat`).
- `src/services/apiClient.ts`: Ghép `VITE_API_URL` + `/api/v1/...`, gửi `Authorization: Bearer`, `X-Client-Platform: web`, `Idempotency-Key` khi thanh toán/huỷ đơn.

## Kiểm tra

```bash
npm run typecheck   # tsc --noEmit
npm run build       # tsc -b && vite build
```
