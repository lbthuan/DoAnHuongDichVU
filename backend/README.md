# Store Manager Backend

Backend quản lý cửa hàng tiện lợi cho app Expo ở `../frontend`.
Node.js + SQL Server (package `mssql`), database **`StoreApp`**.

## Chạy

```bash
cd backend
npm install           # cài mssql (chỉ lần đầu)
npm run db:init       # tạo schema + seed 20 sản phẩm (chỉ lần đầu)
npm start             # API Gateway (cổng 5000) + 7 service nội bộ (5001–5007)
npm run dev           # như trên, tự khởi động lại khi sửa code (--watch)
npm run db:reset      # tạo lại toàn bộ schema + seed
```

Cấu hình trong `backend/.env` (tạo file này, không commit). App đọc địa chỉ
backend từ `frontend/.env.local`:

```
EXPO_PUBLIC_API_URL=http://localhost:5000
```

## Email SMTP

Email chào mừng nhân viên, email đặt lại mật khẩu và mã xác minh đổi mật khẩu dùng SMTP cấu hình trong `backend/.env`. Sao chép các biến `SMTP_*` từ `.env.example`; ví dụ Gmail cần bật xác minh 2 bước và dùng App Password cho `SMTP_PASSWORD`. Mã đổi mật khẩu hết hạn sau 10 phút, chỉ dùng một lần và giới hạn 5 lần nhập sai.

## CSDL

| | |
|---|---|
| Máy chủ | **SQL Server** `127.0.0.1:1433` (instance mặc định) |
| Database | **`StoreApp`** |
| Lược đồ | `backend/sqlserver/schema.sql` (T-SQL) |
| Seed | `backend/sqlserver/seed.sql` — 171 INSERT (20 sản phẩm, 3 chi nhánh, 44 dòng tồn) |
| **File kết nối** | **`backend/src/db/connection.mjs`** (pool `mssql`) |
| Script khởi tạo | `backend/sqlserver/init.mjs` |

Kết nối dùng **SQL Authentication** (driver Node không hỗ trợ Windows Authentication):

```ini
SQL_SERVER=127.0.0.1
SQL_PORT=1433
SQL_DATABASE=StoreApp
SQL_USER=storeapp_app
SQL_PASSWORD=…   # trong backend/.env
SQL_ENCRYPT=false
SQL_TRUST_CERT=true
```

Login `storeapp_app` là `db_owner` của `StoreApp` — tạo bằng `sqlcmd` với Windows
Authentication (một lần):

```sql
CREATE LOGIN [storeapp_app] WITH PASSWORD = N'…';
USE [StoreApp];
CREATE USER [storeapp_app] FOR LOGIN [storeapp_app];
ALTER ROLE db_owner ADD MEMBER [storeapp_app];
```

Mở xem bằng SSMS / Azure Data Studio / `sqlcmd`, hoặc:

```bash
sqlcmd -S 127.0.0.1,1433 -E -I -f 65001 -d StoreApp -Q "SELECT * FROM dbo.inventory_detail"

# Tạo CSDL bằng T-SQL thuần (không cần Node):
sqlcmd -S 127.0.0.1,1433 -E -I -f 65001 -d StoreApp -i backend/sqlserver/schema.sql
sqlcmd -S 127.0.0.1,1433 -E -I -f 65001 -d StoreApp -i backend/sqlserver/seed.sql
```

Toàn bộ CSDL (cấu trúc + dữ liệu) nằm trong 2 file `.sql`; `init.mjs` chỉ chạy
tuần tự `schema.sql` → `seed.sql` khi khởi tạo lần đầu. Chạy lại `npm run db:init`
sau khi cập nhật backend để áp dụng các migration không phá huỷ dữ liệu.

Bảng (32 bảng, đối chiếu `sqlserver/schema.sql` + các migration):
- Danh mục & bán hàng: `branches`, `products`, `categories`, `inventory`, `orders`, `order_items`.
- Kho & phiếu: `inventory_lots`, `stock_transfers`, `stock_transfer_items`,
  `stock_transfer_shortage_lines`, `purchase_drafts`, `stock_audits`, `stock_audit_items`,
  `expired_disposals`, `expired_disposal_evidence`, `expired_disposal_drafts`.
- Nhân sự & tài khoản: `staff`, `staff_branch_assignments` (chi nhánh chính và các chi nhánh được phân công),
  `staff_permissions`, `accounts`, `user_sessions`.
- Loyalty: `loyalty_config`, `loyalty_customers`, `loyalty_promotions`, `loyalty_vouchers`,
  `loyalty_point_transactions`.
- Hệ thống: `notifications`, `idempotency_keys`, `dashboard_overviews`, `revenue_points`,
  `invoice_sync_logs`, `app_migrations`.
View `inventory_detail` gộp tồn kho + sản phẩm + cờ `is_low_stock`.
`notifications` lưu thông báo theo tài khoản nhận; `recipient_user_id` liên kết
`accounts.user_id`, trạng thái đọc dùng `is_read`/`read_at`, còn `target_path` và
`entity_type`/`entity_id` dành cho điều hướng tới nghiệp vụ liên quan.
`notifications` có hạn lưu tự động theo loại, tính từ lúc **đã đọc**
(`read_at`): chuyển kho, phiếu nhập kho, cảnh báo hạn dùng và cập nhật giá bán
30 ngày, đổi quyền nhân viên 90 ngày, huỷ hàng hết hạn 180 ngày. Lưu phiếu nhập
kho sinh thông báo `STOCK_IMPORT` cho nhân viên chi nhánh nhận hàng và Admin. Mỗi lần đổi giá bán trong danh mục,
mọi nhân viên đang hoạt động và Admin nhận thông báo `PRICE_UPDATE` (giá cũ → giá mới). Job trong service `identity` chạy mỗi giờ xoá
các dòng quá hạn; thông báo **chưa đọc** không bao giờ bị xoá tự động. Người
dùng tự chọn thông báo để xoá: nút thùng rác ở màn hình Thông báo mở chế độ
chọn, rồi gọi `DELETE /api/v1/notifications` với body `{ "ids": [...] }`. Đổi hạn lưu bằng `NOTIFICATION_RETENTION_DAYS`,
`NOTIFICATION_RETENTION_DAYS_PERMISSION`, `NOTIFICATION_RETENTION_DAYS_DISPOSAL`
trong `backend/.env`. Chỉ mục phục vụ truy vấn thông báo mới nhất/chưa đọc;
`idempotency_key` dùng để chặn tạo trùng cho cùng một tài khoản.
View `inventory_detail` gộp tồn kho + sản phẩm + cờ `is_low_stock`.

Admin có thể gán một nhân viên vào nhiều chi nhánh; chi nhánh chính vẫn được lưu
ở `staff.branch_id`, còn danh sách chi nhánh được phép làm việc lưu trong
`staff_branch_assignments`. Mọi nhân viên được xem và thao tác nghiệp vụ bán hàng,
giá sản phẩm, nhập kho, tồn kho và doanh thu trong các chi nhánh được gán; chỉ Admin
được chỉnh giá bán hoặc thay đổi phân quyền. Danh sách nhân viên ở phạm vi chi nhánh
được xem bởi mọi tài khoản đã đăng nhập.

Backend có API đọc/đánh dấu thông báo; sự kiện chuyển kho, thay đổi quyền và
cảnh báo hạn dùng tạo thông báo trong ứng dụng. Các thông báo gửi tới nhân viên
được gửi bản sao tới tài khoản Admin hệ thống; thông báo về thay đổi quyền có
nội dung riêng để Admin nhận biết nhân viên liên quan.

Ngày hết hạn của từng dòng nhập hàng được lưu tại `stock_transfer_items.expiry_date`.
Backend quét hàng ngày khi khởi động và mỗi 24 giờ; mặc định tạo cảnh báo khi còn
không quá 30 ngày, gửi tới nhân viên đang hoạt động của chi nhánh và Admin hệ thống.
Có thể đổi ngưỡng bằng `EXPIRY_ALERT_DAYS` trong `backend/.env`. Cảnh báo chỉ xét
chi nhánh đang còn tồn kho cho SKU đó; tồn kho hiện được lưu tổng theo SKU, chưa
theo dõi lượng còn lại riêng cho từng lô.

Mật khẩu tài khoản lưu dạng hash scrypt (`accounts.password_hash`), không lưu chữ thô.

## Kiến trúc (SOA)

Hệ thống chạy **8 tiến trình**: 1 API Gateway (điểm vào duy nhất) và 7 service
nghiệp vụ, mỗi service một cổng riêng và `GET /health` riêng theo đặc tả.

| Service | Cổng | Phụ trách |
|---|---|---|
| API Gateway | **5000** (đặc tả) | định tuyến, CORS, header `X-User-Id`/`X-Store-Id`/`X-Trace-Id` |
| identity | 5001 | đăng nhập, hồ sơ, chi nhánh, nhân viên + phân quyền, thông báo (+ tự dọn thông báo quá hạn lưu) |
| catalog | 5002 | sản phẩm (giá bán) |
| inventory | 5003 | tồn kho, phiếu nhập, nháp phiếu nhập, chuyển kho, huỷ hàng hết hạn |
| order | 5004 | đơn hàng |
| loyalty | 5005 | khách hàng thân thiết, khuyến mãi, voucher |
| integration | 5006 | hoá đơn điện tử / SOAP, log đối soát |
| report | 5007 | dashboard, doanh thu, top sản phẩm (chỉ đọc; cache in-memory TTL 2 phút, timeout 2000ms, trả `stale: true` khi dùng cache cũ) |

Service chỉ mở trên `127.0.0.1`; app và web đi qua gateway. Gateway chỉ định tuyến
các đường dẫn chuẩn `/api/v1/...` (và SOAP `/soap/invoice`) — lớp routing legacy đã gỡ.
Mọi phản hồi JSON dùng chung một envelope v1 `{ data, meta?, stale?, error }`; đường dẫn
cũ trả **404**, đường dẫn `/api/v1/...` chưa mở trả **501 `NOT_IMPLEMENTED`**.
`GET /health`, `GET /api/health` và `GET /api` (danh sách endpoint) giữ nguyên.
Đổi cổng bằng `GATEWAY_PORT`, `IDENTITY_PORT`, `CATALOG_PORT`, `INVENTORY_PORT`,
`ORDER_PORT`, `LOYALTY_PORT`, `INTEGRATION_PORT`, `REPORT_PORT` trong `backend/.env`.

```
backend/
├── gateway/server.mjs        # API Gateway: định tuyến + header nội bộ
├── gateway/routing.mjs       # bảng route v1/SOAP + resolveTarget
├── services/<tên>/server.mjs # entrypoint từng service (cổng riêng)
├── scripts/start-all.mjs     # npm start / npm run dev: chạy cả 8 tiến trình
├── sqlserver/
│   ├── schema.sql          # DDL T-SQL (bảng, view, index)
│   ├── seed.sql            # dữ liệu mẫu — INSERT thuần SQL
│   └── init.mjs            # npm run db:init / db:reset
└── src/
    ├── runtime.mjs         # khung chạy service: listen, tác vụ nền, shutdown
    ├── app.mjs             # ghép router + auth + envelope JSON
    ├── config.mjs          # đọc .env / biến môi trường (cổng service)
    ├── db/
    │   ├── connection.mjs  # FILE KẾT NỐI + transaction
    │   └── rows.mjs        # SQL row → DTO app
    ├── http/
    │   ├── router.mjs      # router :param, phát hiện sai method
    │   └── respond.mjs     # CORS, envelope, đọc body
    ├── middleware/auth.mjs # Bearer token + phân quyền chi nhánh
    ├── repositories/       # chỉ SQL: catalog, orders, transfers, staff, dashboard
    ├── services/           # nghiệp vụ + transaction (dùng chung giữa service)
    └── routes/index.mjs    # gom nhóm route v1 theo service + ENDPOINTS cho GET /api
```

Luồng một request: `client → gateway (định tuyến, gắn header) → service → app (auth, router) → route → service → repository → SQL Server`.
Tác vụ nền: quét hàng cận hạn chạy trong `inventory`, dọn thông báo đã đọc quá hạn lưu chạy trong `identity`.

Quy tắc nghiệp vụ quan trọng nằm ở `services/`:

- Nhận phiếu: đích + số thực nhận, nguồn − số trên phiếu (một lần, kẹp ≥ 0).
- Báo thiếu: đích + (số trên phiếu − số thiếu), nguồn vẫn trừ đủ.
- Chỉ phiếu `PENDING` mới xử lý; xử lý lại → `409 TRANSFER_ALREADY_PROCESSED`.
- Huỷ đơn `COMPLETED` → hoàn tồn theo từng dòng.
- Mọi thao tác đổi tồn chạy trong một transaction (`withTransaction`).

## Tài khoản seed

Mật khẩu chung: `123456` — `accounts.role` có 3 giá trị: `ADMIN` (chủ hệ thống),
`MANAGER` (Quản lý chi nhánh), `STAFF` (nhân viên); mọi nhân viên đều có tài khoản.

`npm run db:accounts` cấp/đặt lại tài khoản cho **toàn bộ** nhân viên trong bảng `staff`
(email lấy từ hồ sơ nhân viên, mật khẩu `123456`) và đồng bộ vai trò tài khoản theo chức
danh: Quản lý → `MANAGER`, còn lại → `STAFF`. Tài khoản `ADMIN` là tài khoản chủ hệ thống,
không gắn hồ sơ nhân viên.

Tài khoản có trên CSDL demo hiện tại:

| Email | Vai trò | Phạm vi |
|---|---|---|
| `thuan@gmail.com` | ADMIN | tất cả chi nhánh |
| `minhanh@cuahang.vn` | MANAGER | Quận 1 |
| `thu@gmail.com` | MANAGER | Quận 1 |
| `hoangnam@cuahang.vn` | STAFF | Quận 1 |
| `ngocmai@cuahang.vn` | STAFF | Quận 1 |
| `giahan@cuahang.vn` | MANAGER | Quận 3 |
| `nhatminh@cuahang.vn` | STAFF | Thủ Đức |

> Sau `npm run db:reset`, ADMIN seed là `admin@storeops.vn`; sau `npm run db:accounts`,
> tài khoản được tạo theo email của từng nhân viên nên danh sách có thể khác bảng trên.

## Endpoint

Xem `GET /api` hoặc `src/routes/index.mjs` (ENDPOINTS được gom trực tiếp từ các file
`src/v1/*.routes.mjs`); toàn bộ API dùng `/api/v1/...` và một envelope v1 duy nhất:

```json
{ "data": { }, "meta": { "message": "…" }, "error": null }
```

Lỗi: `{ "data": null, "error": { "code": "VALIDATION_ERROR", "message": "…", "fields": {} } }`.

Health check công khai: `GET /api/health`. `BACKEND_API_SPEC.md` là hợp đồng cũ trước khi thống nhất `/api/v1/...`.

## Ảnh sản phẩm

Backend **không trả `imageUrl`** — app map ảnh theo SKU ở
`frontend/src/constants/productImages.ts`, ảnh nằm trong
`frontend/assets/images/products/`.
Thêm sản phẩm mới: thả ảnh `sp-0xx.jpg` vào thư mục đó, thêm dòng `require(...)`
vào file map, rồi tạo sản phẩm qua API/app (bảng `products` có cột `image_file`).
