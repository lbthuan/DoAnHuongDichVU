# Báo cáo triển khai — Phần Bạn A: Bán Hàng POS & Khuyến Mãi (SOA `/api/v1`)

## 1. Nguyên tắc an toàn và tách biệt
- **Không đụng thư mục `frontend/`**: Giữ nguyên 100% mã nguồn App Mobile Expo của Thuần.
- **Không sửa logic Backend Mobile (`/api/*`)**: Toàn bộ 27/27 unit test gốc và các đường dẫn `/api/...` giữ nguyên 100%.
- **Tách thư mục Web riêng biệt**: Toàn bộ giao diện Web POS và In hóa đơn nằm tại `web-app/src/features/pos/`, sẵn sàng để **Bạn B** ghép thêm `web-app/src/features/admin/` và `web-app/src/features/inventory/`.

## 2. Các hạng mục Backend đã hoàn thành (`backend/src/v1/`)

| Hạng mục | Thành phần / File | Chi tiết |
|---|---|---|
| **Gateway & Heartbeat 5 phút** | `gateway/server.mjs`, `src/v1/auth.v1.routes.mjs` | Mở định tuyến `/api/v1/auth`, `/api/v1/products`, `/api/v1/inventories`, `/api/v1/orders`, `/api/v1/loyalty`; gắn header `X-User-Id`, `X-User-Role`, `X-Store-Id` từ JWT; mở `POST /api/v1/auth/heartbeat` cập nhật `user_sessions` & trạng thái trực ca POS. |
| **Xem trước đơn (Preview)** | `POST /api/v1/orders/preview` | Gọi nội bộ `Catalog` (`/internal/products/batch`) lấy giá chuẩn (không tin giá từ client), gọi nội bộ `Loyalty` (`/internal/loyalty/vouchers/validate`) tính giảm giá và điểm dự kiến. |
| **Tạo đơn có Idempotency-Key & Trừ kho nội bộ** | `POST /api/v1/orders`, `src/v1/idempotency.mjs` | Bắt buộc `Idempotency-Key` lưu bảng `dbo.idempotency_keys` (SHA-256 `request_hash`, TTL 24h); khởi tạo đơn `PENDING` → gọi HTTP nội bộ `POST /internal/inventories/deduct` (`WHERE quantity >= qty`) → chuyển `COMPLETED`. |
| **Hủy đơn hoàn kho `/api/v1`** | `POST /api/v1/orders/:orderId/cancel` | Yêu cầu `Idempotency-Key`; gọi đồng bộ `POST /internal/inventories/restock` trên Inventory Service trước khi hủy đơn. |
| **Xuất dữ liệu in hóa đơn** | `GET /api/v1/orders/:orderId/receipt` | Trả mẫu hóa đơn bán lẻ chi tiết cho máy in nhiệt 80mm. |
| **10 API Loyalty Service (`:5005`)** | `src/v1/loyalty.v1.routes.mjs`, `src/v1/loyalty.v1.service.mjs` | Tra cứu khách SĐT/QR (`lookup`), CRUD khuyến mãi (`promotions`), xem/sửa cấu hình điểm & hạng thẻ (`config`), đổi điểm lấy voucher trong 1 DB transaction (`vouchers/redeem`), xem điểm & lịch sử điểm (`points`), kho voucher cá nhân (`vouchers`), kèm tạo nhanh khách hàng tại quầy. |
| **RabbitMQ `order.completed`** | `src/v1/rabbitmq.mjs`, `services/loyalty/server.mjs` | Order Service phát sự kiện `order.completed` lên exchange `soa.events`; Loyalty Service consume queue `loyalty.order.completed`, cộng điểm `floor(totalAmount / 10000)` chống trùng theo `orderId` và tự nâng hạng thẻ (`MEMBER` → `SILVER` → `GOLD` → `PLATINUM`). Hỗ trợ tự động fallback bất đồng bộ khi máy dev chưa bật RabbitMQ Docker. |

## 3. Ứng dụng Web POS (`web-app/`)
- Đăng nhập ca bán hàng (`/login`) & tự động gửi Heartbeat mỗi 5 phút.
- Màn hình bán hàng POS (`/pos`): Quét barcode/SKU (`F2`), tìm kiếm/lọc danh mục, tra cứu khách hàng Loyalty & đổi điểm (`F4`), áp voucher/mã khuyến mãi, thanh toán chống bấm đúp (`F9`), xem lịch sử đơn & hủy đơn hoàn kho.
- Màn hình in hóa đơn (`/pos/receipt/:orderId`): Chuẩn giấy in nhiệt 80mm (`@media print`).

## 4. Hướng dẫn chạy nhanh

```bash
# Terminal 1 — Backend SOA (cổng 5000 + 5001..5007)
cd backend
npm install
npm run db:init
npm start

# (Tuỳ chọn) Bật RabbitMQ bằng Docker
docker compose -f backend/docker-compose.rabbitmq.yml up -d

# Terminal 2 — Web POS (http://localhost:5173)
cd web-app
npm install
npm run dev
```
