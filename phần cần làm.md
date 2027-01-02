## **PHẦN 1 — Backend Core: Gateway, Auth, Identity, Catalog & Inventory**

**Mục tiêu:** Sửa lỗi đang fail test, chuẩn hóa bảo mật/Auth, chuẩn hóa toàn bộ REST API của Identity/Catalog/Inventory đúng đặc tả và mở sẵn các Internal API cho Phần 2.

### **Phạm vi file sở hữu (tránh đụng Phần 2 & 3)**

- gateway/server.mjs
- auth.mjs, password.mjs, app.mjs
- auth.v1.routes.mjs, users.v1.routes.mjs, stores.v1.routes.mjs, staff.v1.routes.mjs
- catalog.v1.routes.mjs, categories.v1.routes.mjs
- inventory.v1.routes.mjs, staff.service.mjs, inventory.service.mjs, transfers.service.mjs, audits.service.mjs
- Các file test tương ứng trong backend/tests/

### **Đầu việc chi tiết**

1. **Fix bug chặn tạo user khi không cấu hình SMTP (ưu tiên cao nhất)  
   **
   - Sửa create() trong staff.service.mjs: nếu chưa cấu hình SMTP thì vẫn cho tạo tài khoản (dùng body.password nếu có, hoặc sinh temporaryPassword trả về 1 lần giống resetPassword); chỉ gửi email khi SMTP đã cấu hình.
   - Chạy lại npm test đảm bảo pass 118/118 (hiện v1.users.test.mjs đang fail do lỗi này).
2. **Chuẩn hóa API Gateway & Xác thực (FR-GW-01..05, FR-ID-01..02, FR-ID-10, NFR-11)  
   **
   - **Gateway (gateway/server.mjs)**:
     - Cho phép cấu hình host của từng downstream service qua env (IDENTITY_HOST, CATALOG_HOST..., fallback 127.0.0.1) để chạy được trong Docker Network.
     - Bổ sung **Rate Limiting** (in-memory hoặc sliding window) theo IP & header X-Client-Platform (web / mobile) bảo vệ các API công khai.
     - Đổi GET /health trả envelope chuẩn { data, error: null }.
   - **Thu hồi phiên thật sự khi Logout (FR-ID-02)**:
     - Trong authenticate() (auth.mjs) và POST /api/v1/auth/refresh (auth.v1.routes.mjs): nếu JWT có sessionId, kiểm tra bảng user_sessions — nếu logout_at IS NOT NULL thì từ chối 401 UNAUTHORIZED.
   - _(Kiểm tra yêu cầu giảng viên)_: Đặc tả ghi mật khẩu dùng bcrypt (BR-ID-02), hiện code dùng scrypt (password.mjs) — nếu chấm chặt thì thêm gói bcryptjs (vẫn hỗ trợ verify hash cũ để không vỡ seed) và bổ sung role CUSTOMER vào CK_accounts_role trong schema.sql.
3. **Hoàn thiện Identity Service (:5001)  
   **
   - **Đúng đường dẫn & logic On-Duty (FR-ID-08, BR-ID-03)**: Thêm route GET /api/v1/stores/:storeId/staff/on-duty truy vấn bảng user_sessions lọc role = 'CASHIER', logout_at IS NULL, last_active_at >= NOW - 30 phút, trả về userId, fullName, phone, email, role, loginAt, lastActiveAt (Manager gọi storeId khác → 403).
   - **Hoàn thiện /api/v1/users**: Thêm PUT /api/v1/users/:id (cập nhật được cả role và storeId/branchIds); bổ sung phân trang page/size và lọc role, storeId, keyword cho GET /api/v1/users.
   - **Hoàn thiện /api/v1/stores**: Bổ sung 3 cột phone, lat, lng vào bảng branches (migration an toàn) và API GET/POST/PUT /api/v1/stores + phân trang page/size.
   - **Mở 2 Internal API cho Phần 2 (Report Service)**:
     - GET /internal/stores → trả \[{ storeId, name, isMainBranch }\]
     - GET /internal/staff/on-duty/count?storeId=... → trả { count } (đếm từ user_sessions theo BR-ID-03).
4. **Hoàn thiện Catalog Service (:5002)  
   **
   - Thêm cột description cho bảng categories và trả/nhận trong CRUD /api/v1/categories.
   - Đổi GET /api/v1/categories và GET /api/v1/categories/:id sang { permission: null } (mọi user đăng nhập đều xem được).
   - Sửa GET /api/v1/products?categoryId=... lọc theo category_id (vẫn giữ lọc category theo tên).
   - Chấp nhận thêm alias sellingPrice (tương đương price), imageUrl, status trong POST/PUT /api/v1/products.
5. **Hoàn thiện Inventory Service (:5003)  
   **
   - **Bắt buộc Idempotency-Key (NFR-09)** bằng requireIdempotencyKey + executeIdempotent (serviceName: 'InventoryService') cho 4 endpoint:
     - POST /api/v1/inventories/imports
     - POST /api/v1/inventories/imports/:id/confirm
     - POST /api/v1/inventories/transfers/:id/approve
     - POST /api/v1/inventories/transfers/:id/receive
   - **Sửa luồng phiếu nhập 2 bước đúng đặc tả (FR-IV-02, UC-05)**:
     - POST /api/v1/inventories/imports: nhận { storeId?, items: \[{ productId/sku, quantity, unitCost }\], note } (tự sinh mã PN-... nếu thiếu, không bắt buộc payload legacy lines), tạo phiếu ở trạng thái PENDING (chưa cộng tồn kho).
     - POST /api/v1/inventories/imports/:id/confirm: kiểm tra status === 'PENDING', cộng tồn kho + tạo lô trong transaction và đổi sang RECEIVED (phiếu đã RECEIVED trả 409).
     - _(Giữ nguyên /api/purchase-receipts cho mobile không bị vỡ)._
   - **Chuẩn hóa transfers & phân trang**:
     - POST /api/v1/inventories/transfers: hỗ trợ nhận { toStoreId, items: \[{ productId/sku, quantity }\], note } (tự lấy fromBranchId từ X-Store-Id hoặc fromStoreId, tự sinh mã CK-..., tự map sku → inventory.id).
     - Thêm phân trang page/size cho GET /imports, GET /transfers, GET /audits; thêm lọc direction=OUT|IN cho GET /transfers.
   - **Mở 1 Internal API cho Phần 2**:
     - GET /internal/inventories/alerts/count?storeId=... → trả { count } (đếm quantity <= min_threshold).

### **Tiêu chí nghiệm thu (Phần 1)**

- cd backend && npm test pass 100%, viết thêm test cho: logout thu hồi token, stores/:id/staff/on-duty, imports 2 bước + Idempotency-Key, transfers approve/receive idempotent, và 3 internal API mới.

## **PHẦN 2 — Backend Async (RabbitMQ + SOAP), Report SOA (Redis), Tách DB & Docker Compose**

**Mục tiêu:** Hoàn thiện đúng chất **kiến trúc Microservices / SOA**: tự động đồng bộ hóa đơn điện tử qua RabbitMQ + Retry, Report Service gọi HTTP nội bộ + Redis Cache, tách DB riêng không FK xuyên service và chạy cả hệ thống bằng 1 lệnh docker-compose up.

### **Phạm vi file sở hữu (tránh đụng Phần 1 & 3)**

- integration/server.mjs, integration.v1.routes.mjs
- rabbitmq.mjs
- orders.v1.routes.mjs, orders.v1.service.mjs
- loyalty.v1.routes.mjs, loyalty.v1.service.mjs
- reports.v1.routes.mjs
- connection.mjs, thư mục backend/sqlserver/ (script tách DB)
- Dockerfile và docker-compose.yml ở root dự án

### **Đầu việc chi tiết**

1. **Nối RabbitMQ Consumer cho Integration Service + Exponential Backoff (UC-16, Mục 4)  
   **
   - Trong rabbitmq.mjs:
     - Khai báo thêm queue durable integration.order.completed bind vào exchange soa.events với routing key order.completed.
     - Viết startIntegrationOrderConsumer(onOrderCompleted) (và bổ sung fallback gọi nội bộ khi máy dev chưa bật RabbitMQ giống Loyalty).
   - Trong integration/server.mjs:
     - Khi nhận sự kiện order.completed, tự đóng gói XML InvoiceRequest (đúng mẫu mục 5.2) kèm idempotencyKey, traceId và gửi sang SOAP endpoint (POST /soap/invoice hoặc INVOICE_SOAP_URL mock bên ngoài).
     - Cài cơ chế **Retry Exponential Backoff** (ví dụ: thử lại tối đa 3 lần với delay 1s → 2s → 4s) nếu nhận soap:Fault hoặc timeout/mất mạng; cập nhật retry_count, status (SYNCED/FAILED), error_message vào invoice_sync_logs.
   - Kiểm chứng end-to-end: Tạo đơn ở POS → tự động thấy 1 bản ghi SYNCED xuất hiện trong GET /api/v1/integrations/invoices/logs mà không cần gọi tay SOAP.
2. **Hoàn thiện Order Service (:5004) & Loyalty Service (:5005)  
   **
   - Mở Internal API GET /internal/orders/summary trên Order Service nhận from, to, previousFrom, previousTo, storeId, granularity, limit: trả tổng doanh thu, doanh thu kỳ trước, số đơn, chuỗi doanh thu theo bucket (UTC+7), top sản phẩm bán chạy, doanh thu nhóm theo chi nhánh.
   - Trong orders.v1.service.mjs: bỏ truy vấn DB trực tiếp sang bảng branches (gọi GET /internal/stores để lấy tên chi nhánh in hóa đơn).
   - Trong loyalty.v1.service.mjs: thêm phân trang page/size cho GET /api/v1/loyalty/customers/:customerId/vouchers.
3. **Nâng cấp Report Service (:5007) sang chuẩn SOA + Redis Cache (FR-RP-04..08, UC-15b, UC-18)  
   **
   - Cài đặt client Redis (redis hoặc ioredis), cache theo key từng nguồn dữ liệu (TTL 2–5 phút); giữ cơ chế fallback in-memory nếu môi trường local chưa bật Redis.
   - Chuyển 4 endpoint báo cáo (reports.v1.routes.mjs) từ query SQL trực tiếp sang **gọi HTTP nội bộ song song với timeout 2000ms mỗi nguồn**:
     - dashboard: gọi song song GET /internal/orders/summary, GET /internal/staff/on-duty/count, GET /internal/inventories/alerts/count. Nếu **1 nguồn** timeout/lỗi → chỉ nguồn đó dùng cache cũ + đánh dấu stale: true, 2 nguồn còn lại vẫn trả dữ liệu mới.
     - revenue: gọi GET /internal/orders/summary.
     - top-products: gọi GET /internal/orders/summary + POST /internal/products/batch để ghép tên sản phẩm.
     - stores-comparison: gọi GET /internal/orders/summary + GET /internal/stores để ghép tên chi nhánh.
4. **Tách Database riêng từng service & Đóng gói Docker Compose (NFR-06, NFR-12)  
   **
   - Tách 1 DB StoreApp thành **6 DB riêng trên SQL Server** (không tạo bất kỳ Foreign Key nào xuyên service):
     - StoreIdentityDB: branches, staff, staff_branch_assignments, staff_permissions, accounts, user_sessions, notifications
     - StoreCatalogDB: categories, products
     - StoreInventoryDB: inventory, inventory_lots, stock_transfers, stock_transfer_items, stock_transfer_shortage_lines, stock_audits, stock_audit_items, purchase_drafts, expired_disposals, expired_disposal_evidence, expired_disposal_drafts, idempotency_keys
     - StoreOrderDB: orders, order_items, idempotency_keys
     - StoreLoyaltyDB: loyalty_config, loyalty_customers, loyalty_promotions, loyalty_vouchers, loyalty_point_transactions, idempotency_keys
     - StoreIntegrationDB: invoice_sync_logs, idempotency_keys
     - _(Report Service là Read-Only qua HTTP nội bộ + Redis, không sở hữu DB nghiệp vụ)._
   - Viết script init/seed cho các DB tách riêng + chuẩn hóa useUTC: true / SYSUTCDATETIME() (NFR-12).
   - Viết Dockerfile cho backend & web-app, và tạo docker-compose.yml tại thư mục gốc để chạy toàn bộ hệ thống bằng **1 lệnh docker-compose up -d --build** gồm: sqlserver, rabbitmq, redis, api-gateway (:5000), 7 microservice (:5001–:5007) và web-app.

### **Tiêu chí nghiệm thu (Phần 2)**

- docker-compose up dựng đủ toàn bộ container và GET <http://localhost:5000/health> báo 7/7 service "up".
- Tắt thử inventory-service hoặc làm chậm > 2000ms → GET /api/v1/reports/dashboard vẫn trả 200 kèm stale: true (lấy cache Redis).
- Tạo đơn hàng thành công → Loyalty tự cộng điểm **VÀ** Integration tự xuất log SOAP SYNCED qua RabbitMQ.

## **PHẦN 3 — Hoàn thiện toàn bộ Web Application (web-app/)**

**Mục tiêu:** Đảm bảo Web có **đầy đủ 100% chức năng** của cả 3 phân hệ (FR-WEB-01 Admin, FR-WEB-02 Manager, FR-WEB-03 POS Cashier), sửa dứt điểm các trang lỗi/lệch API và xây Layout điều hướng dùng chung.

### **Phạm vi file sở hữu (độc lập hoàn toàn với Backend)**

- Toàn bộ thư mục web-app/src/

### **Đầu việc chi tiết**

1. **Dựng Layout dùng chung, Phân quyền điều hướng & Auto-Refresh Token  
   **
   - Tạo component dùng chung web-app/src/components/AppLayout.tsx (Sidebar + Topbar) thay thế các &lt;nav className="admin-nav"&gt; copy-paste rời rạc ở từng trang.
   - Ẩn/hiện menu đúng vai trò:
     - **ADMIN**: Dashboard & Báo cáo, Đơn hàng, Chi nhánh, Nhân viên & Trực ca, Danh mục, Sản phẩm, Tồn kho, Cảnh báo tồn, Phiếu nhập, Chuyển kho, Kiểm kê, Hàng hết hạn, Khuyến mãi & Loyalty, Log hóa đơn SOAP, Thông báo, Quầy POS.
     - **MANAGER**: Dashboard & Báo cáo, Đơn hàng, Nhân viên & Trực ca (chi nhánh mình), Danh mục, Sản phẩm, Tồn kho, Cảnh báo tồn, Phiếu nhập, Chuyển kho, Kiểm kê, Hàng hết hạn, Thông báo, Quầy POS _(ẩn Chi nhánh, Khuyến mãi/Loyalty, Log SOAP)_.
     - **CASHIER**: Quầy POS, Thông báo.
   - Sửa LoginPage.tsx: đăng nhập xong tự điều hướng đúng vai trò (ADMIN → /admin/reports, MANAGER → /admin/reports, CASHIER → /pos).
   - Sửa PosPage.tsx:
     - Thêm nút trên topbar quay về trang Quản trị / Kho / Thông báo (nếu là ADMIN hoặc MANAGER).
     - Thay dropdown chi nhánh hardcode b1, b2, b3 bằng danh sách lấy từ GET /api/v1/stores.
     - Thêm nút **"Lịch sử điểm"** trong thẻ khách hàng (gọi GET /api/v1/loyalty/customers/:customerId/points).
   - Sửa apiClient.ts: khi gặp HTTP 401, tự động gọi POST /api/v1/auth/refresh 1 lần để lấy accessToken mới và retry request gốc; chỉ clear session nếu refresh thất bại.
2. **Xây mới 4 trang/tab chức năng đang THIẾU HOÀN TOÀN  
   **
   - **Trang Quản lý Đơn hàng (/admin/orders)** (FR-WEB-01, FR-WEB-02, UC-19):
     - Gọi GET /api/v1/orders có phân trang (page/size), bộ lọc: chi nhánh (Admin), khoảng ngày fromDate–toDate (validate ≤ 31 ngày), trạng thái (PENDING/COMPLETED/CANCELLED), thu ngân (cashierId lấy từ danh sách nhân viên chi nhánh).
     - Modal/panel **Xem chi tiết đơn hàng** (GET /api/v1/orders/:orderId), nút **In hóa đơn** (/pos/receipt/:orderId), nút **Hủy đơn** (POST /api/v1/orders/:orderId/cancel kèm lý do & Idempotency-Key).
   - **Trang Tồn kho tổng hợp chi nhánh (/catalog-inventory/inventories)** (FR-IV-01, FR-WEB-02):
     - Gọi GET /api/v1/inventories: ô tìm kiếm tên/SKU/barcode, checkbox "Chỉ xem hàng sắp hết (lowStockOnly)", Admin chọn chi nhánh, phân trang, badge cảnh báo tồn thấp.
   - **Mục Cấu hình Loyalty** trong PromotionsPage.tsx (FR-LY-04, FR-WEB-01):
     - Thêm card/tab gọi GET /api/v1/loyalty/config & PUT /api/v1/loyalty/config để Admin chỉnh tỷ lệ quy đổi điểm (pointsPerAmount) và ngưỡng hạng SILVER / GOLD / PLATINUM.
   - **Tab "Nhân viên đang trong ca (On-Duty)"** trong UsersPage.tsx + KPI trên ReportsPage.tsx (UC-17, UC-18):
     - Gọi GET /api/v1/stores/:storeId/staff/on-duty hiển thị Cashier đang trong ca, giờ bắt đầu ca (loginAt), SĐT, nút làm mới.
     - Thêm thẻ KPI **"Nhân viên đang trong ca"** (dashboard.activeStaffCount) vào ReportsPage.
3. **Sửa bug & bổ sung đầy đủ thao tác cho các trang đã có  
   **
   - **ImportsPage.tsx & importsApi.ts**:
     - Sửa form tạo phiếu nhập cho phép thêm **nhiều dòng sản phẩm** (chọn SKU từ danh sách sản phẩm, số lượng, **giá nhập unitCost**), cho Admin chọn chi nhánh, gửi Idempotency-Key khớp contract mới của Phần 1.
     - Sửa hiển thị cột Tổng SL / Số mặt hàng (tính từ mảng items), nút **Xác nhận phiếu nhập** chỉ bật khi phiếu ở trạng thái PENDING (kèm Idempotency-Key).
   - **TransfersPage.tsx & transfersApi.ts**:
     - Bổ sung **form Lập phiếu chuyển kho mới** (POST /api/v1/inventories/transfers: chọn chi nhánh đích + chọn nhiều sản phẩm theo tồn kho hiện tại của chi nhánh nguồn).
     - Bổ sung nút **Báo thiếu** (POST .../report-shortage), nút **Hủy phiếu** (POST .../cancel), gắn Idempotency-Key cho nút Duyệt & Nhận hàng, thêm lọc chi nhánh & chiều đi/đến.
   - **ProductsPage.tsx**:
     - Sửa lỗi **lệch 3 cột bảng HTML** (đưa cột Hình về đúng vị trí thứ 3 khớp &lt;thead&gt;).
     - Sửa banner dòng 387 đang in chuỗi base64 thay vì tên sản phẩm.
     - Thêm ô nhập URL/upload ảnh sản phẩm khi thêm/sửa.
   - **UsersPage.tsx**:
     - Khi bấm **Sửa** cho phép đổi cả **vai trò** và **chi nhánh / nhiều chi nhánh** (gọi PUT /api/v1/users/:id).
     - Thêm thanh tìm kiếm keyword, lọc theo storeId / role và phân trang.
   - **StoresPage.tsx** & **CategoriesPage.tsx**:
     - StoresPage: bổ sung trường phone, lat, lng trên form và bảng + phân trang.
     - CategoriesPage: bổ sung trường description trên form và bảng.
   - **ExpiredDisposalsPage.tsx**:
     - Cho Admin chọn chi nhánh (bỏ hardcode b1), đổi textarea base64 thành &lt;input type="file" accept="image/\*"&gt; (tự đọc FileReader sang base64), thêm nút **Xem ảnh minh chứng** (GET .../evidence).

### **Tiêu chí nghiệm thu (Phần 3)**

- cd web-app && npm run typecheck && npm run build pass không lỗi.
- Test đầy đủ 3 luồng tài khoản ADMIN, MANAGER, CASHIER từ lúc login: không bị kẹt màn hình, không còn lỗi 400 ở Nhập kho/Chuyển kho, mọi chức năng đặc tả FR-WEB-01/02/03 đều thao tác được trực tiếp trên giao diện.