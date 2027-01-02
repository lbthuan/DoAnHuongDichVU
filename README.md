# Store Manager — Ứng dụng quản lý cửa hàng tiện lợi

Ứng dụng di động cho quản lý chuỗi cửa hàng tiện lợi: xem doanh thu, tồn kho, phiếu nhập/chuyển
kho, đơn hàng và nhân viên theo từng chi nhánh. Dự án tách hai phần độc lập, giao tiếp qua HTTP/JSON:

```
frontend/   App Expo / React Native (Expo Router, TypeScript)  →  gọi API Gateway
backend/    SOA: API Gateway + 7 service Node.js (node:http) + SQL Server (StoreApp)
mota/       Tài liệu đề bài và báo cáo hướng dẫn chạy
```

## Tính năng chính

- **Tổng quan**: doanh thu hôm nay / tuần / tháng / năm so với kỳ trước, số đơn, số nhân viên đang
  trực ca, số mặt hàng sắp hết, biểu đồ doanh thu 7 ngày, sản phẩm bán chạy, lợi nhuận (ước tính khi
  thiếu giá nhập).
- **Đơn hàng**: lọc theo chi nhánh / kỳ / trạng thái / thu ngân, phân trang từ server, xem chi tiết,
  huỷ đơn (đơn đã hoàn tất thì hoàn lại tồn kho).
- **Tồn kho**: tồn theo từng chi nhánh, lô hàng kèm hạn sử dụng, cảnh báo cận hạn, huỷ hàng hết hạn
  kèm ảnh bằng chứng.
- **Phiếu kho**: nhập hàng từ nhà cung cấp (có nháp phiếu nhập tự lưu), tạo phiếu chuyển kho, nhận
  hàng, báo thiếu, huỷ phiếu.
- **Nhân viên**: hồ sơ, phân công nhiều chi nhánh, 7 nhóm quyền, khoá/mở khoá, xoá mềm, ai đang trực
  ca (thu ngân đăng nhập POS và hoạt động trong 30 phút gần nhất).
- **Cá nhân**: cập nhật hồ sơ, đổi mật khẩu; phiên đăng nhập được lưu lại (SecureStore trên máy,
  localStorage trên web).
- **Thông báo**: sự kiện trong app; backend quét hàng cận hạn mỗi 24 giờ và tự xoá thông báo **đã
  đọc** quá hạn lưu (30 ngày với chuyển kho / cảnh báo hạn dùng, 90 ngày với đổi quyền, 180 ngày với
  huỷ hàng hết hạn). Thông báo chưa đọc không bị xoá; người dùng xoá ngay được bằng nút thùng rác.
- **Phân quyền 3 cấp**: ADMIN (chủ hệ thống) → MANAGER (quản lý chi nhánh) → STAFF (nhân viên).

## Kiến trúc

```
App Expo (iOS/Android) — src/app, src/services, src/context
        │ HTTP/JSON + "Authorization: Bearer <token>"
        ▼
API Gateway :5000 (cổng đặc tả SOA)
        │ HTTP nội bộ 127.0.0.1
        ▼
identity :5001 · catalog :5002 · inventory :5003 · order :5004
loyalty :5005 · integration :5006 · report :5007
        │ TDS
        ▼
SQL Server 127.0.0.1:1433 — database StoreApp
```

Gateway là điểm vào duy nhất; mỗi service chỉ bind `127.0.0.1`, có `GET /health` riêng và dùng chung
CSDL (mỗi service tự xác thực token, không tin `userId`/`storeId` từ body). Backend không dùng
framework ngoài `node:http`; frontend không truy cập CSDL trực tiếp.

## Yêu cầu môi trường

| Thành phần | Yêu cầu |
|---|---|
| Node.js | ≥ 20 |
| SQL Server | 2019+ (bật TCP/IP cổng `1433`, có login SQL) |
| Điện thoại | Expo Go (cùng Wi-Fi với máy tính) hoặc giả lập Android/iOS |
| npm | đi kèm Node.js |

## Cài đặt và chạy lần đầu

### 1. Clone dự án

```bash
git clone https://github.com/lebathuan03052005-coder/DoAnHuongDichVU.git
cd DoAnHuongDichVU
```

### 2. Tạo CSDL

Tạo login SQL có quyền trên database `StoreApp` (hoặc dùng `sa` cho môi trường dev).

### 3. Cấu hình backend

Tạo file `backend/.env` (không commit) với tối thiểu các biến sau, rồi sửa cho đúng máy:

```ini
GATEWAY_PORT=5000
HOST=0.0.0.0
SQL_SERVER=127.0.0.1
SQL_PORT=1433
SQL_DATABASE=StoreApp
SQL_USER=storeapp_app
SQL_PASSWORD=…
TOKEN_SECRET=…
```

Bảng đầy đủ các biến ở mục **Cấu hình** bên dưới.

### 4. Cài đặt và khởi động backend

```bash
cd backend
npm install            # chỉ lần đầu
npm run db:init        # tạo schema + dữ liệu mẫu
npm run db:accounts    # cấp tài khoản đăng nhập cho mọi nhân viên (mật khẩu 123456)
npm start              # API Gateway 5000, 7 service nội bộ 5001–5007
```

Kiểm tra: mở `http://localhost:5000/health` (hoặc `/api/health`), thấy `"status": "ok"` và cả 7 service
`"up"` là đã sẵn sàng. Khi khởi động, terminal in ra cổng gateway, cổng từng service và tên CSDL.

### 5. Cấu hình và khởi động frontend

```bash
cd frontend
npm install
```

Tạo `frontend/.env.local`:

```
EXPO_PUBLIC_API_URL=http://localhost:5000
```

Gateway chỉ mở cổng `5000` (đổi bằng `GATEWAY_PORT` trong `backend/.env`).

```bash
npm start        # mở Expo Dev Tools, quét QR bằng Expo Go
```

Chạy trên **điện thoại thật**: đổi `localhost` thành IP LAN của máy tính (ví dụ
`http://192.168.1.92:5000`), giữ `HOST=0.0.0.0` trong `backend/.env`, và mở firewall cổng `5000`.
Chạy **giả lập Android**: dùng `http://10.0.2.2:5000`.

### Các lệnh thường dùng

| Thư mục | Lệnh | Việc làm |
|---|---|---|
| `backend` | `npm start` | Chạy API Gateway (5000) và 7 service nội bộ (5001–5007) |
| `backend` | `npm run dev` | Như trên, kèm tự khởi động lại khi sửa code |
| `backend` | `npm test` | Chạy bộ test `node:test` (21 test) |
| `backend` | `npm run db:init` / `npm run db:reset` | Tạo mới / tạo lại schema + dữ liệu mẫu |
| `backend` | `npm run db:accounts` | Cấp/đặt lại tài khoản cho toàn bộ nhân viên |
| `frontend` | `npm start` / `npm run android` / `npm run web` | Expo Go / giả lập Android / bản web |
| `frontend` | `npm run lint` | ESLint + kiểm tra kiểu |

## Cấu hình

### `backend/.env`

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `GATEWAY_PORT` / `HOST` | `5000` / `127.0.0.1` | Cổng và địa chỉ lắng nghe của API Gateway (dùng `HOST=0.0.0.0` khi test trên điện thoại) |
| `IDENTITY_PORT`, `CATALOG_PORT`, `INVENTORY_PORT`, `ORDER_PORT`, `LOYALTY_PORT`, `INTEGRATION_PORT`, `REPORT_PORT` | `5001`–`5007` | Cổng nội bộ của từng service (chỉ bind `127.0.0.1`) |
| `SQL_SERVER` / `SQL_PORT` | `127.0.0.1` / `1433` | Địa chỉ SQL Server |
| `SQL_DATABASE` | `StoreApp` | Tên database |
| `SQL_USER` / `SQL_PASSWORD` | — | Login SQL (driver Node không hỗ trợ Windows Authentication) |
| `SQL_ENCRYPT` / `SQL_TRUST_CERT` | `false` / `true` | Tắt mã hoá với SQL Server local dùng chứng chỉ tự ký |
| `TOKEN_SECRET` | giá trị mẫu | Khoá ký token — **phải đổi khi chạy thật** |
| `TOKEN_TTL_HOURS` | `12` | Thời hạn token đăng nhập |
| `CORS_ORIGIN` | trống | Trống = cho phép mọi origin (chỉ nên dùng khi dev) |
| `EXPIRY_ALERT_DAYS` | `30` | Số ngày trước hạn để cảnh báo hàng cận hạn |
| `NOTIFICATION_RETENTION_DAYS` | `30` | Số ngày giữ thông báo **đã đọc** loại chuyển kho / cảnh báo hạn dùng |
| `NOTIFICATION_RETENTION_DAYS_PERMISSION` | `90` | Số ngày giữ thông báo đã đọc loại đổi quyền nhân viên |
| `NOTIFICATION_RETENTION_DAYS_DISPOSAL` | `180` | Số ngày giữ thông báo đã đọc loại huỷ hàng hết hạn |

### `frontend/.env.local`

| Biến | Ý nghĩa |
|---|---|
| `EXPO_PUBLIC_API_URL` | Địa chỉ backend cho mọi nhóm API (mặc định) |
| `EXPO_PUBLIC_AUTH_SERVICE_URL`, `..._REPORT_SERVICE_URL`, `..._ORDER_SERVICE_URL`, `..._INVENTORY_SERVICE_URL`, `..._STAFF_SERVICE_URL` | (Tuỳ chọn) Trỏ riêng từng nhóm API; service nội bộ chỉ bind `127.0.0.1` nên trên điện thoại vẫn phải dùng gateway |

Nếu thiếu `EXPO_PUBLIC_API_URL`: bản dev chạy bằng dữ liệu mẫu kèm cảnh báo, bản production báo lỗi
ngay khi khởi động — app không bao giờ âm thầm dùng dữ liệu giả khi phát hành.

## Tài khoản demo

Mật khẩu chung: `123456`.

| Email | Vai trò | Phạm vi |
|---|---|---|
| `thuan@gmail.com` | ADMIN | tất cả chi nhánh |
| `minhanh@cuahang.vn` | MANAGER | Quận 1 |
| `thu@gmail.com` | MANAGER | Quận 1 |
| `hoangnam@cuahang.vn` | STAFF | Quận 1 |
| `ngocmai@cuahang.vn` | STAFF | Quận 1 |
| `giahan@cuahang.vn` | MANAGER | Quận 3 |
| `nhatminh@cuahang.vn` | STAFF | Thủ Đức |

> Bảng trên là dữ liệu đang có trong CSDL demo. `npm run db:reset` nạp lại seed
> (`backend/sqlserver/seed.sql`, ADMIN `admin@storeops.vn`); `npm run db:accounts` tạo/đặt lại tài
> khoản theo email của từng nhân viên với mật khẩu `123456`. Tài khoản bị khoá dùng để test 401/403:
> khoá một nhân viên trong màn Nhân viên.

## Phân quyền

`accounts.role` có 3 giá trị: `ADMIN`, `MANAGER`, `STAFF`. Ngoài vai trò, mỗi thao tác còn bị kiểm tra
theo bảng `staff_permissions` (7 nhóm quyền):

`orders` · `products` · `pricing` · `import` · `inventory` · `revenue` · `staff`

| Quyền mặc định | MANAGER | STAFF |
|---|---|---|
| orders, products, import, inventory, revenue | ✅ | ✅ |
| pricing (đổi giá bán), staff (quản lý nhân viên) | ❌ (Admin cấp riêng) | ❌ |

- ADMIN không gắn hồ sơ nhân viên → xem/ghi mọi chi nhánh, không bị giới hạn bởi bảng quyền.
- MANAGER/STAFF chỉ đọc–ghi trong các chi nhánh được phân công (`staff_branch_assignments`); yêu cầu
  chi nhánh khác trả `403`.
- Mỗi request đều kiểm tra lại tài khoản: nhân viên bị khoá hoặc bị xoá thì token mất hiệu lực ngay.

## API

Địa chỉ: `http://localhost:5000` theo đặc tả SOA (máy khác trong LAN: `http://<IP>:5000`). Toàn bộ API
dùng đường dẫn `/api/v1/...` thống nhất (và SOAP `/soap/invoice`), phản hồi trong một envelope v1.
Danh sách endpoint đang mở xem ở `GET /api`. Gateway đã gỡ lớp routing cũ: đường dẫn cũ
trả `404 NOT_FOUND`, đường dẫn `/api/v1/...` chưa mở trả `501 NOT_IMPLEMENTED`.

**Xác thực**: `POST /api/v1/auth/login` trả `accessToken` (HMAC-SHA256, hạn 12 giờ). Mọi API khác gửi
`Authorization: Bearer <token>`.

**Định dạng trả về**:

```json
{ "data": { }, "meta": { "message": "Đã lưu phiếu nhập PN-001" }, "error": null }

{ "data": null, "error": { "code": "VALIDATION_ERROR", "message": "…", "fields": { "email": "Bắt buộc" } } }
```

**Mã lỗi thường gặp**: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED` / `INVALID_CREDENTIALS`,
`403 FORBIDDEN` / `ACCOUNT_LOCKED`, `404 NOT_FOUND`, `409` xung đột nghiệp vụ (mã phiếu trùng, đơn đã huỷ…),
`429 LOGIN_RATE_LIMITED` (5 lần sai / 15 phút), `500 INTERNAL_ERROR`.
`POST /api/v1/users/:id/reset-password` trả mật khẩu tạm ngẫu nhiên 8 ký tự trong trường
`temporaryPassword` — chỉ hiện một lần.

| Nhóm | Endpoint |
|---|---|
| Xác thực | `POST /api/v1/auth/login`, `GET /api/v1/auth/me`, `POST /api/v1/auth/heartbeat`, `GET/PATCH /api/v1/auth/profile`, `POST /api/v1/auth/change-password`, `POST /api/v1/auth/forgot-password` |
| Chi nhánh | `GET /api/v1/stores`, `POST/PUT/DELETE /api/v1/stores[/:id]` |
| Tổng quan | `GET /api/v1/reports/dashboard`, `/api/v1/reports/revenue`, `/api/v1/reports/top-products`, `/api/v1/reports/stores-comparison` |
| Đơn hàng | `GET/POST /api/v1/orders`, `GET /api/v1/orders/:orderId`, `POST /api/v1/orders/:orderId/cancel`, `POST /api/v1/orders/preview` |
| Tồn kho | `GET /api/v1/inventories`, `GET/POST /api/v1/inventories/expired-disposals`, `GET /api/v1/inventories/expiry-lots`, `PATCH /api/v1/products/:sku/price` |
| Nhập hàng | `GET/POST /api/v1/inventories/imports`, `PATCH /api/v1/inventories/imports/:id`, `GET/PUT/DELETE /api/v1/inventories/purchase-drafts[/:id]` |
| Phiếu kho | `GET/POST /api/v1/inventories/transfers`, `POST /api/v1/inventories/transfers/:id/receive`, `…/report-shortage`, `…/cancel` |
| Nhân viên | `GET/POST /api/v1/users`, `PATCH /api/v1/users/:id`, `PATCH /api/v1/users/:id/permissions`, `POST …/lock`, `POST …/unlock`, `POST …/reset-password`, `DELETE /api/v1/users/:id` |
| Thông báo | `GET /api/v1/notifications`, `PATCH /api/v1/notifications/:id/read`, `PATCH /api/v1/notifications/read-all`, `DELETE /api/v1/notifications` (body `ids`) |

Hợp đồng chi tiết: `GET /api` (nguồn thật) và `backend/docs/expired-disposals-api.md`;
`backend/BACKEND_API_SPEC.md` là hợp đồng cũ trước khi thống nhất `/api/v1/...`.

**SOAP hoá đơn điện tử (giả lập)**: `GET /soap/invoice?wsdl`, `POST /soap/invoice` (nhận XML
`InvoiceRequest`, trả `InvoiceResponse` hoặc `soap:Fault`), log ở `GET /api/v1/integrations/invoices/logs`
(Admin). File XML mẫu (đơn hợp lệ, đơn lỗi) nằm ở `backend/docs/soap-samples/`; hướng dẫn và câu lệnh
`curl`: `backend/docs/soap-invoice-api.md`.

## Cơ sở dữ liệu

SQL Server `127.0.0.1:1433`, database **`StoreApp`**.

| Nhóm | Bảng |
|---|---|
| Danh mục | `branches`, `products`, `inventory`, `inventory_lots` |
| Bán hàng | `orders`, `order_items` |
| Kho | `stock_transfers`, `stock_transfer_items`, `stock_transfer_shortage_lines`, `purchase_drafts`, `expired_disposals`, `expired_disposal_evidence` |
| Nhân sự | `staff`, `staff_branch_assignments`, `staff_permissions`, `accounts` |
| Khác | `notifications`, `dashboard_overviews`, `revenue_points` |

- Lược đồ: `backend/sqlserver/schema.sql` · Dữ liệu mẫu: `backend/sqlserver/seed.sql`
- Tạo mới / tạo lại: `cd backend && npm run db:init` / `npm run db:reset`
- `npm run db:init` cũng bỏ bảng `cleanup_requests`/`cleanup_request_items` và thông báo loại `CLEANUP`
  của bản cũ (nếu có); bảng thông báo dùng hạn lưu tự động thay cho phiếu dọn dẹp.
- Mọi thao tác đổi tồn kho chạy trong transaction (`withTransaction`), tồn kho không bao giờ âm.

## Kiểm thử

```bash
cd backend && npm test     # node:test — 21 test: phân quyền, chi nhánh, dashboard, thông báo, hoạt động POS
cd frontend && npm run lint && npx tsc --noEmit
```

## Cấu trúc thư mục

```
my-mobile-app/
├─ backend/
│  ├─ .env                  # cấu hình cổng + SQL Server (không commit)
│  ├─ sqlserver/            # schema.sql, seed.sql, init.mjs
│  ├─ gateway/server.mjs    # API Gateway cổng 5000: định tuyến tới 7 service
│  ├─ services/             # entrypoint từng service: identity, catalog, inventory, order, loyalty, integration, report
│  ├─ docs/                 # tài liệu API bổ sung (huỷ hàng hết hạn)
│  ├─ scripts/              # start-all.mjs (npm start/dev), staff-accounts.mjs (db:accounts)
│  ├─ tests/                # node:test
│  └─ src/
│     ├─ runtime.mjs        # khung chạy service: listen, tác vụ nền, shutdown
│     ├─ app.mjs            # router, CORS, envelope, rate limit đăng nhập
│     ├─ routes/            # endpoint + quyền từng route
│     ├─ services/          # nghiệp vụ, transaction
│     ├─ repositories/       # câu SQL
│     └─ middleware/auth.mjs # token, chi nhánh, staff_permissions
└─ frontend/
   ├─ .env.local            # EXPO_PUBLIC_API_URL (không commit)
   ├─ assets/images/products # ảnh sản phẩm sp-001…sp-020.jpg
   └─ src/
      ├─ app/               # màn hình (Expo Router): (tabs)/index, orders, inventory, staff, profile, login, …
      ├─ services/api/      # config.ts, apiClient.ts, *Service.ts
      ├─ context/           # AppContext (phiên đăng nhập, dữ liệu dùng chung), ToastContext
      └─ components/        # UI dùng lại theo nhóm chức năng
```

## Ảnh sản phẩm

Ảnh nằm ở `frontend/assets/images/products/sp-001.jpg … sp-020.jpg`, map theo SKU trong
`frontend/src/constants/productImages.ts` (backend không trả URL ảnh). Thêm sản phẩm: thả ảnh
`sp-0xx.jpg` vào thư mục → thêm dòng `require(...)` → tạo sản phẩm qua app/API → khởi động lại Metro.

## Tài liệu khác

- `backend/README.md` — kiến trúc backend, luồng nghiệp vụ, cấu hình chi tiết.
- `backend/BACKEND_API_SPEC.md` — hợp đồng API đầy đủ (request/response từng endpoint).
- `backend/docs/expired-disposals-api.md` — API huỷ hàng hết hạn kèm ảnh bằng chứng.
- `mota/` — đề bài gốc và báo cáo hướng dẫn chạy/kết nối backend–frontend.

## Lỗi thường gặp

| Hiện tượng | Nguyên nhân | Cách xử lý |
|---|---|---|
| `Cổng 5000 (hoặc 5001–5007) đang bị tiến trình khác giữ` | Còn backend cũ đang chạy | Tắt tiến trình cũ hoặc đổi `GATEWAY_PORT`/`<SERVICE>_PORT` |
| `Không kết nối được CSDL` | Sai `SQL_*`, chưa bật TCP/IP 1433 | Kiểm tra `.env`, bật TCP/IP, chạy lại `db:init` |
| App hiện dữ liệu mẫu | Thiếu `EXPO_PUBLIC_API_URL` | Tạo `frontend/.env.local`, khởi động lại Expo |
| Điện thoại báo lỗi mạng | Gọi `localhost`, khác Wi-Fi, firewall chặn | Dùng IP LAN, `HOST=0.0.0.0`, mở cổng 5000 |
| Tự về màn đăng nhập | Token hết hạn 12 giờ hoặc tài khoản bị khoá | Đăng nhập lại, kiểm tra trạng thái nhân viên |
| `403` khi xem dữ liệu | Sai chi nhánh hoặc thiếu quyền | Dùng đúng tài khoản/chi nhánh, nhờ Admin cấp quyền |
