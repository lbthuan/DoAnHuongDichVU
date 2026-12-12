# Kiến trúc Microservices (SOA) — Hạ tầng, API Gateway & Identity Service

Thư mục `services/` chứa phần tách dần hệ thống Quản lý chuỗi cửa hàng & Bán hàng POS sang kiến trúc hướng dịch vụ (SOA — 8 microservices).  
Thư mục `backend/` và `frontend/` gốc được giữ nguyên 100% làm tham khảo.

---

## 1. Tổng quan những gì đã hoàn thành (Thành viên 1)

### 1.1. Hạ tầng Docker (`docker-compose.yml` & `.env.example` ở thư mục gốc)
- **Docker Network nội bộ**: `soa-network` (`driver: bridge`) dùng để các service giao tiếp qua tên service.
- **Containers hạ tầng**:
  - `sqlserver` (`mcr.microsoft.com/mssql/server:2022-latest`, port `1433`, volume `sqlserver_data`)
  - `rabbitmq` (`rabbitmq:3.13-management-alpine`, AMQP port `5672`, Management UI port `15672`, volume `rabbitmq_data`)
  - `redis` (`redis:7-alpine`, port `6379`, volume `redis_data`)
- **Containers microservices đang chạy**:
  - `api-gateway` (Port `5000`)
  - `identity-service` (Port `5001`, kết nối DB riêng `IdentityDB`)
- **Khung cấu hình mẫu đã comment sẵn** trong `docker-compose.yml` cho 6 service còn lại:
  - `catalog-service` (`5002`, `CatalogDB`)
  - `inventory-service` (`5003`, `InventoryDB`)
  - `order-service` (`5004`, `OrderDB`)
  - `loyalty-service` (`5005`, `LoyaltyDB`)
  - `integration-service` (`5006`, `IntegrationDB`)
  - `report-service` (`5007`, Read-Only + Redis Cache)

---

### 1.2. API Gateway Service (`services/api-gateway/`, Port `5000`)

Cấu trúc phân tầng với Node.js >= 20 (`"type": "module"`) + Express 4:

```text
services/api-gateway/
├── .dockerignore
├── .env.example
├── Dockerfile
├── package.json
├── scripts/
│   └── verify-gateway-flow.js    # Script chạy kiểm thử luồng 8 bước qua HTTP
├── src/
│   ├── app.js                    # Khởi tạo Express (helmet -> trace -> cors -> rateLimit -> routes)
│   ├── server.js                 # HTTP server + graceful shutdown (đóng Redis)
│   ├── config/index.js           # Load .env và cấu hình mặc định 7 service trong soa-network
│   ├── controllers/health.controller.js
│   ├── middlewares/
│   │   ├── trace.middleware.js   # Sinh/giữ X-Trace-Id (UUID), chuẩn hóa X-Client-Platform, log truy cập
│   │   ├── cors.middleware.js    # Chỉ áp dụng CORS cho web; bỏ qua khi X-Client-Platform: mobile
│   │   ├── rateLimit.middleware.js # Giới hạn tần suất tách biệt web (120) và mobile (60)
│   │   ├── auth.middleware.js    # Verify JWT tập trung, check Redis blacklist (bl:<jti>), gắn X-User-*
│   │   └── error.middleware.js   # Xử lý 404 và format lỗi thống nhất
│   ├── routes/
│   │   ├── health.routes.js      # GET /health
│   │   └── index.js              # Chặn /internal/* (403) + gắn auth + proxy 7 services
│   ├── services/proxy.service.js # http-proxy-middleware v3 (pathFilter, chống giả mạo header, 502/504)
│   └── utils/
│       ├── errors.js
│       ├── redis.js
│       └── response.js
└── tests/
    └── gateway.test.js           # Automated unit/integration tests
```

#### Chức năng chính đã cài đặt
- **Reverse Proxy (`FR-GW-01`)**: Định tuyến sang 7 service qua biến môi trường (mặc định tên service Docker `http://<service-name>:<port>`):
  - `/api/v1/auth`, `/auth/me`, `/api/v1/users`, `/api/v1/stores` → `identity-service:5001`
  - `/api/v1/categories`, `/api/v1/products` → `catalog-service:5002`
  - `/api/v1/inventories` → `inventory-service:5003`
  - `/api/v1/orders` → `order-service:5004`
  - `/api/v1/loyalty` → `loyalty-service:5005`
  - `/soap/invoice`, `/api/v1/integrations` → `integration-service:5006`
  - `/api/v1/reports` → `report-service:5007`
- **Public Routes (qua không cần JWT)**: `GET /health`, `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`, `GET /soap/invoice` (kèm `?wsdl`), `POST /soap/invoice`, và `OPTIONS`.
- **Chống giả mạo & Xác thực JWT (`FR-GW-02`, `NFR-03`)**: Xóa sạch mọi `x-user-id`, `x-user-role`, `x-store-id` từ client bên ngoài, xác thực Bearer token + Redis blacklist (`bl:<jti>`), rồi tự gắn lại 3 header nội bộ từ JWT.
- **Chặn route nội bộ**: Mọi request tới `/internal/*` từ bên ngoài bị chặn với `403 INTERNAL_ENDPOINT_FORBIDDEN`.
- **Chuẩn hóa JSON (`FR-GW-03`)**:
  - Thành công: `{ "data": ..., "meta": ..., "error": null }`
  - Lỗi (`401`, `403`, `404`, `429`, `502 BAD_GATEWAY`, `504 GATEWAY_TIMEOUT`): `{ "data": null, "error": { "code": "...", "message": "..." } }`.

---

### 1.3. Identity Service (`services/identity-service/`, Port `5001`)

Cấu trúc phân tầng sạch `routes -> controllers -> services -> repositories` với DB riêng `IdentityDB`:

```text
services/identity-service/
├── .dockerignore
├── .env.example
├── Dockerfile
├── package.json
├── sql/
│   └── init.sql                  # Schema IdentityDB + dữ liệu seed (mật khẩu 123456 hash bcrypt)
├── src/
│   ├── app.js
│   ├── server.js                 # Tự động chạy initDatabase() khi khởi động + graceful shutdown
│   ├── config/index.js
│   ├── db/
│   │   ├── connection.js         # mssql pool (UTC), tự tạo IdentityDB nếu chưa có, withTransaction
│   │   ├── init.js               # CLI runner (db:init / db:reset)
│   │   └── redis.js              # Redis client cho token blacklist
│   ├── middlewares/
│   │   ├── authContext.middleware.js # Đọc X-User-Id, X-User-Role, X-Store-Id & kiểm tra BR-ID-04
│   │   ├── error.middleware.js
│   │   └── trace.middleware.js
│   ├── repositories/
│   │   ├── session.repository.js # user_sessions, refresh_tokens, truy vấn on-duty 30 phút
│   │   ├── store.repository.js   # stores
│   │   └── user.repository.js    # users
│   ├── services/
│   │   ├── auth.service.js       # login, logout, refresh (rotation), heartbeat, getMe
│   │   ├── health.service.js
│   │   ├── store.service.js      # CRUD stores, staff, on-duty, internal read-only summary
│   │   └── user.service.js       # CRUD users (4 vai trò chuẩn, bcrypt hash)
│   ├── controllers/              # auth, user, store, health controllers
│   ├── routes/                   # auth, user, store, health, internal, index routes
│   └── utils/                    # errors, pagination (max size 100), response, token (JWT + jti)
└── tests/
    └── identity.service.test.js  # Kiểm thử sql/init.sql & luồng 17 API qua Gateway
```

#### Database `IdentityDB` (`sql/init.sql`)
- **4 bảng độc lập** (không có FK chéo DB khác, lưu thời gian UTC bằng `SYSUTCDATETIME()`):
  1. `dbo.stores` (`id`, `name`, `address`, `phone`, `lat`, `lng`, `status`, `created_at`, `updated_at`)
  2. `dbo.users` (`id`, `username`, `email`, `password_hash`, `full_name`, `phone`, `role`, `store_id`, `status`, `created_at`, `updated_at`)
  3. `dbo.user_sessions` (`id`, `user_id`, `store_id`, `role`, `client_platform`, `login_at`, `last_active_at`, `logout_at`)
  4. `dbo.refresh_tokens` (`id`, `user_id`, `session_id`, `token_hash`, `expires_at`, `revoked_at`, `created_at`)
- **4 vai trò chuẩn**: `Admin`, `Manager`, `Cashier`, `Customer` (đã chuyển `STAFF` cũ sang `Cashier`).

#### Tài khoản & Chi nhánh seed mẫu (mật khẩu tất cả: `123456`)
- **Chi nhánh**: `b1` (Quận 1), `b2` (Quận 3), `b3` (Thủ Đức).
- **Tài khoản**:
  - `admin` (`admin@storeops.vn`) — `Admin`, `storeId: null`
  - `minhanh` (`minhanh@cuahang.vn`) — `Manager`, `storeId: b1`
  - `hoangnam` (`hoangnam@cuahang.vn`) — `Cashier`, `storeId: b1` (có phiên mẫu đang trong ca)
  - `ngocmai` (`ngocmai@cuahang.vn`) — `Cashier`, `storeId: b1` (phiên mẫu quá 30 phút không heartbeat)
  - `tuananh` (`tuananh@cuahang.vn`) — `Cashier`, `storeId: b1`, `status: INACTIVE`
  - `giahan` (`giahan@cuahang.vn`) — `Manager`, `storeId: b2`
  - `nhatminh` (`nhatminh@cuahang.vn`) — `Cashier`, `storeId: b3`
  - `thuha` (`thuha@khachhang.vn`) — `Customer`, `storeId: null`

#### Danh sách API đã triển khai trong Identity Service
- **Health**: `GET /health`
- **Auth**:
  - `POST /api/v1/auth/login` (sai username hoặc mật khẩu đều trả `401`: `"Tên đăng nhập hoặc mật khẩu không chính xác"`)
  - `POST /api/v1/auth/logout` (ghi `logout_at`, thu hồi refresh token & blacklist `jti`)
  - `POST /api/v1/auth/refresh` (rotate refresh token & cấp access token mới)
  - `POST /api/v1/auth/heartbeat` (chỉ `Cashier`, cập nhật `last_active_at`)
  - `GET /api/v1/auth/me` (và alias `GET /auth/me`)
- **Users (Admin)**: `GET /api/v1/users`, `GET /api/v1/users/:userId`, `POST /api/v1/users`, `PUT /api/v1/users/:userId`, `DELETE /api/v1/users/:userId`
- **Stores & Staff**:
  - `GET /api/v1/stores`, `GET /api/v1/stores/:storeId`, `POST /api/v1/stores`, `PUT /api/v1/stores/:storeId`, `DELETE /api/v1/stores/:storeId`
  - `GET /api/v1/stores/:storeId/staff` (`Manager` khác `X-Store-Id` bị chặn `403 Forbidden`)
  - `GET /api/v1/stores/:storeId/staff/on-duty` (chỉ trả `Cashier` `ACTIVE`, `logout_at IS NULL`, `last_active_at` trong 30 phút gần nhất; `Manager` khác `X-Store-Id` bị chặn `403 Forbidden`)
- **Internal (chỉ nội bộ Docker Network, phục vụ Report Service)**:
  - `GET /internal/stores`
  - `GET /internal/stores/:storeId/on-duty`

---

## 2. Hướng dẫn chạy & Kiểm thử

### Chạy toàn bộ hạ tầng + Gateway + Identity bằng Docker Compose
Từ thư mục gốc dự án (`DoAnHuongDichVU/`):
```powershell
Copy-Item .env.example .env
docker compose up -d --build
```
- API Gateway: `http://localhost:5000/health`
- Identity Service (nội bộ/debug): `http://localhost:5001/health`
- RabbitMQ Management UI: `http://localhost:15672` (`soa_admin` / `soa_rabbit_2026`)

### Kiểm thử luồng E2E sau khi bật Docker Compose
- **Cách 1 (VS Code REST Client)**: mở file `test-gateway.http` ở thư mục gốc và bấm **Send Request** lần lượt từ bước 1 đến 9.
- **Cách 2 (Script CLI tự động)**:
  ```powershell
  npm --prefix services/api-gateway run test:flow
  ```

### Chạy Unit / Integration Tests (không cần bật Docker/SQL Server)
```powershell
npm --prefix services/api-gateway test
npm --prefix services/identity-service test
```

---

## 3. Hướng dẫn cho các thành viên khác ghép thêm Service (Port 5002 → 5007)
1. Tạo thư mục service mới trong `services/<ten-service>/` kèm `package.json`, `Dockerfile`, `.env.example`, và endpoint `GET /health`.
2. Đọc 3 header do API Gateway truyền xuống (`X-User-Id`, `X-User-Role`, `X-Store-Id`) và giữ nguyên `X-Trace-Id` khi log/gọi nội bộ.
3. Mỗi service dùng **1 database riêng** trên `sqlserver` (`CatalogDB`, `InventoryDB`, `OrderDB`, `LoyaltyDB`, `IntegrationDB`), tuyệt đối không tạo Foreign Key chéo database.
4. Bỏ comment block service tương ứng trong `docker-compose.yml` ở thư mục gốc và chạy lại `docker compose up -d --build <ten-service>`.

