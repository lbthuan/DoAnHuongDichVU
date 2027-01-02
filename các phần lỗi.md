**1-Crash trên chế độ 6 DB độc lập: hasPermission() fallback SQL sang staff\_permissions trên non-Identity DB / db = null + Hardcode tên DB gây đệ quy vô hạn nếu đổi \*\_DB\_NAME**\


- **File & dòng:** auth.mjs, auth.mjs, auth.v1.routes.mjs, crossServiceLookup.mjs, stores.v1.routes.mjs, catalog.v1.routes.mjs
- **Lỗi:**
  - /internal/auth/verify chỉ nhồi các dòng có trong staff\_permissions vào auth.permissions. Ở auth.mjs:125, điều kiện permission in auth.permissions nếu thiếu key sẽ rơi xuống db.get('SELECT enabled FROM staff\_permissions ...') → **crash HTTP 500** trên Report Service (db === null) và 5 service còn lại (Invalid object name 'staff\_permissions').
  - isSeparatedSoaDb(db, 'StoreIdentityDB') và db?.databaseName === 'StoreCatalogDB' so sánh cứng chuỗi mặc định thay vì config.serviceDatabases.\*. Nếu đổi env IDENTITY\_DB\_NAME, Identity Service tự nhận diện mình là DB tách rồi gọi /internal/auth/verify vào **chính mình** gây đệ quy vô hạn; countStoreRelatedData/countProductRelatedData cũng rơi về nhánh query trực tiếp bảng của service khác → crash SQL 500.

**2-Cross-DB SQL & Null-DB Crash trên 3 luồng legacy khi chạy 6 DB (Report, Order, Inventory)**\


- **File & dòng:**
  - report/server.mjs + routes/index.mjs + dashboard.service.mjs
  - orders.service.mjs + orders.repository.mjs
  - inventory.service.mjs, inventory.service.mjs
- **Lỗi:**
  - report-service chạy requiresDb: false (db = null) nhưng vẫn đăng ký registerDashboardRoutes (/api/dashboard/\*) gọi SQL trực tiếp → **crash TypeError: Cannot read properties of null (500)**.
  - PATCH /api/orders/:id/cancel gọi restockOrder() chạy SELECT/UPDATE inventory JOIN products trực tiếp trên StoreOrderDB → **crash SQL Invalid object name 'inventory' (500)**.
  - POST /api/purchase-receipts có newProducts chạy SELECT/INSERT products và findOrCreateCategory trực tiếp trên StoreInventoryDB → **crash SQL Invalid object name 'products'/'categories' (500)**.

**3-Thiếu ch.on('error', ...) trên AMQP Channel trong rabbitmq.mjs có thể làm sập process**

- **File & dòng:** rabbitmq.mjs, rabbitmq.mjs
- **Lỗi:** Cả publisher và consumer channel đều thiếu ch.on('error', ...). Khi RabbitMQ restart hoặc phát lỗi cấp channel, Node.js ném Unhandled 'error' event làm crash Order/Loyalty/Integration Service (trên local start-all.mjs, 1 service chết sẽ kéo tắt cả 8 tiến trình).


**4 Gọi HTTP nội bộ notifyBranchMembers ngay bên trong SQL withTransaction()**\


- **File & dòng:** transfers.service.mjs, transfers.service.mjs, transfers.service.mjs, transfers.service.mjs, transfers.service.mjs, transfers.service.mjs, expiredDisposals.service.mjs
- **Lỗi:** Ở chế độ 6 DB, giữ lock DB trong khi gọi HTTP sang Identity Service; nếu Identity Service chậm/lỗi sẽ rollback luôn nghiệp vụ kho (vi phạm Service Autonomy NFR-02).

**5 Integration SOAP: trùng log khi cấu hình INVOICE\_SOAP\_URL loopback, thiếu unique index SYNCED, và fallback timeout 5s < tổng retry 7s**\


- **File & dòng:** integration.v1.routes.mjs, integration.v1.routes.mjs, rabbitmq.mjs
- **Lỗi:** Nếu cấu hình INVOICE\_SOAP\_URL trỏ vào chính /soap/invoice, isDefaultLocalEndpoint thành false → cả syncInvoice lẫn consumer cùng insert log tạo 2 bản ghi SYNCED. Bảng invoice\_sync\_logs không có filtered unique index cho (idempotency\_key) WHERE status = N'SYNCED' nên 2 message trùng song song có thể tạo 2 hóa đơn. Ở chế độ fallback không RabbitMQ, callInternalService timeout 5000ms trong khi retry mất 1s + 2s + 4s = 7s → dễ báo 504 giả.

**6 Report Service Redis Cache: redisClient.get/set không có timeout wrapper**\


- **File & dòng:** reportCache.mjs, reportCache.mjs
- **Lỗi:** withTimeout(..., 2000) chỉ bọc compute(), không bọc readEntry/writeEntry. Nếu Redis treo TCP (không đóng socket ngay), request báo cáo sẽ treo quá 2000ms thay vì fallback In-Memory.

**7 Order & Loyalty: GET /api/v1/orders lọc ngày theo UTC (lệch 7h VN) & cho phép 32 ngày; markVoucherUsedInternal không check changes === 1; multi-branch Manager bị ép về branchId chính khi POS checkout**\


- **File & dòng:** orders.v1.service.mjs, orders.v1.service.mjs, loyalty.v1.service.mjs
- **Lỗi:**
  - fromDate=YYYY-MM-DD parse thành 00:00Z (= 07:00 VN), rơi mất đơn từ 00:00–06:59 VN; MAX\_RANGE\_MS + 86\_400\_000 cho phép 32 ngày thay vì ≤ 31 ngày.
  - markVoucherUsedInternal không kiểm tra changes === 0 khi 2 quầy cùng dùng 1 voucher/lượt cuối promotion → chốt trùng cả 2 đơn thay vì trả 409 để hoàn kho bù trừ.
  - resolveCashierAndStore ép storeId = auth.branchId || headerStoreId cho non-Admin → Manager được gán nhiều chi nhánh không checkout được ở chi nhánh thứ 2.

**8 docker-compose.yml & init-microservices.mjs: build: chỉ gắn ở db-init, sqlserver thiếu healthcheck, kiểm tra 1 bảng markerTable thiếu an toàn**\


- **File & dòng:** docker-compose.yml, docker-compose.yml, docker-compose.yml, init-microservices.mjs, init-microservices.mjs
- **Lỗi:** Nếu SQL Server khởi động lần đầu > 60s, db-init (restart: "no") thoát lỗi 1 làm toàn bộ 7 microservice không khởi động. Nếu chạy docker compose up -d --build api-gateway (build riêng 1 service), image sẽ không được build lại vì build: chỉ đặt ở db-init. init-microservices.mjs chỉ kiểm tra 1 bảng markerTable nên nếu lần init trước gián đoạn giữa chừng sẽ bỏ qua các bảng còn thiếu.

**9.Hàm dateOnly() dùng local getters trên cột SQL DATE (useUTC: true) + so sánh CAST(SYSUTCDATETIME() AS date) lệch múi giờ kinh doanh VN**

- **File & dòng:** rows.mjs, expiredDisposals.repository.mjs, expiredDisposals.repository.mjs, expiryNotifications.service.mjs
- **Lỗi:** Với useUTC: true, expiry\_date về dạng 00:00:00Z; gọi getFullYear()/getMonth()/getDate() sẽ lùi 1 ngày nếu chạy ở timezone âm (nên dùng getUTC\*). Đồng thời từ 00:00–06:59 giờ VN, CAST(SYSUTCDATETIME() AS date) vẫn là ngày hôm qua.

**10.Nginx giới hạn body 10 MB nhỏ hơn giới hạn upload ảnh hủy hàng (5 ảnh × 10 MB):** nginx.conf (client\_max\_body\_size 10m;) vs inventory.v1.routes.mjs (75 MB). 

**11.Vận hành Backend nhỏ:**

- Chỉ order/server.mjs chạy cron purgeExpiredIdempotencyKeys; inventory/server.mjs và loyalty/server.mjs chưa có cron dọn idempotency\_keys.
- inventory/server.mjs quét hạn dùng sau 3s nhưng trong docker-compose.yml không depends\_on catalog-service/identity-service → dễ fail lượt đầu và phải chờ 24h.
- gateway/server.mjs, gateway/server.mjs trả { success: false, error } thay vì { data: null, error } khi Gateway tự báo lỗi trên route /api/v1/\*.
- transfers.service.mjs sinh mã PN-${Date.now()} / CK-${Date.now()} dễ trùng nếu 2 request cùng millisecond; orders.v1.service.mjs cắt chuỗi deduct:${idempotencyKey}.slice(0, 64) làm mất 7 ký tự cuối nếu key dài đủ 64 ký tự.
- staff.v1.routes.mjs và inventory.v1.routes.mjs chưa xử lý storeId=ALL (sẽ lọc = 'ALL' trả 0).
- config.mjs chưa chặn INTERNAL\_SERVICE\_KEY mặc định khi NODE\_ENV=production; password.mjs verifyScrypt nên bọc try/catch tránh RangeError với hash hỏng.


