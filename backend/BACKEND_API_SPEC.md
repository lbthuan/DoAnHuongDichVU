# Đặc tả Tích hợp Backend (SOA API Contract)

Tài liệu này mô tả kiến trúc giao tiếp, cấu trúc JSON, quy tắc nghiệp vụ và danh sách API mà Backend (theo kiến trúc **SOA**) cần cung cấp để khớp với ứng dụng di động **Store Manager** (`my-mobile-app`).

> **Trạng thái hiện tại:** app đang chạy bằng mock data (`USE_MOCK = true` khi chưa cấu hình URL). Tài liệu này là hợp đồng để backend triển khai, sau đó chỉ cần điền biến môi trường là app chuyển sang gọi API thật, không phải sửa code màn hình.
>
> **Lưu ý (Đợt 3):** tài liệu này mô tả hợp đồng cũ dùng đường dẫn `/api/...`. Toàn bộ API hiện đã thống nhất về `/api/v1/...` (và SOAP `/soap/invoice`) với một envelope `{ data, meta?, stale?, error }`; lớp routing legacy đã gỡ. Danh sách endpoint thật lấy từ `GET /api`.

---

## 1. Kiến trúc kết nối SOA

Frontend gọi qua **1 API Gateway chung** hoặc tách **từng Service URL riêng** thông qua biến môi trường `.env` của Expo:

| Biến môi trường | Service phụ trách |
| :--- | :--- |
| `EXPO_PUBLIC_API_URL` | API Gateway chung (dùng mặc định nếu không tách URL) |
| `EXPO_PUBLIC_AUTH_SERVICE_URL` | Auth & Branch Service |
| `EXPO_PUBLIC_REPORT_SERVICE_URL` | Dashboard / Report Service |
| `EXPO_PUBLIC_ORDER_SERVICE_URL` | Order Service |
| `EXPO_PUBLIC_INVENTORY_SERVICE_URL` | Inventory / Product / Purchase / Transfer Service |
| `EXPO_PUBLIC_STAFF_SERVICE_URL` | Staff & Permission Service |

Quy ước URL: biến môi trường là **origin** (VD `https://api.cuahang.vn`), app tự nối path `/api/...`. Dấu `/` ở cuối được app cắt bỏ.

### 1.1. Gateway và service đang chạy

Backend chạy 8 tiến trình theo đúng kiến trúc SOA: API Gateway (cổng **5000**, app gọi vào cổng này) và 7 service nội bộ `identity` 5001, `catalog` 5002, `inventory` 5003, `order` 5004, `loyalty` 5005, `integration` 5006, `report` 5007 — mỗi service chỉ bind `127.0.0.1` và có `GET /health` riêng.

- Gateway chỉ phục vụ đường dẫn `/api/...` (app đang dùng). `/api/v1/...` của đặc tả và `/soap/...` trả **501 `NOT_IMPLEMENTED`**.
- Lý do: hợp đồng tham số chưa khớp (backend dùng `branchId` thay `storeId`, `limit` thay `size`, doanh thu theo `period`/`days` thay `from`/`to`), nên không mở alias để tránh trả sai dữ liệu.
- Response vẫn giữ envelope `{ success, message?, data }` như mục 2.3 để app không phải đổi cách đọc.

---

## 2. Quy chuẩn chung

### 2.1. Headers

* Mọi request gửi kèm:
  ```http
  Accept: application/json
  Authorization: Bearer <accessToken>
  ```
* `Content-Type: application/json` **chỉ gửi khi request có body** (POST/PATCH/PUT có payload). Request `GET` và `PATCH` không body (VD `receive`, `cancel`, `unlock`) **không** có header này — backend không được bắt buộc `Content-Type` ở các endpoint đó.
* Token sai/hết hạn → HTTP **`401 Unauthorized`**. App lập tức xoá phiên và chuyển về `/login`; body lỗi chỉ dùng để log, không hiển thị.

### 2.2. CORS (bắt buộc khi chạy Expo Web)

Backend phải trả các header sau cho origin của app (dev: `http://localhost:8081`):

```http
Access-Control-Allow-Origin: <origin của app>
Vary: Origin
Access-Control-Allow-Methods: GET, POST, PATCH, PUT, DELETE, OPTIONS
Access-Control-Allow-Headers: Accept, Content-Type, Authorization
Access-Control-Max-Age: 600
```

`OPTIONS` (preflight) trả **204** không body. Thiếu CORS thì bản web không gọi được API dù bản mobile vẫn chạy.

### 2.3. Định dạng JSON Envelope

App chấp nhận **cả hai** kiểu: envelope hoặc trả thẳng dữ liệu. Khuyến nghị dùng envelope để có `message` hiển thị Toast.

**Thành công (`2xx`):**
```json
{
  "success": true,
  "message": "Thông báo thành công (tuỳ chọn, app hiển thị lên Toast)",
  "data": {}
}
```

**Thất bại (`4xx` / `5xx`):**
```json
{
  "success": false,
  "error": {
    "code": "EMAIL_ALREADY_EXISTS",
    "message": "Email này đã được sử dụng cho nhân viên khác",
    "fields": {
      "email": "Email đã tồn tại"
    }
  }
}
```

Quy tắc app áp dụng (backend cần biết để không trả về kiểu dữ liệu gây lỗi im lặng):

1. HTTP `2xx` **nhưng** `success: false` → app coi là **lỗi nghiệp vụ**, hiển thị `error.message` (hoặc `message`), không dùng `data`.
2. HTTP `4xx/5xx` → hiển thị `error.message`, fallback `message`, fallback `"Yêu cầu thất bại (mã <status>)"`. `error.code` và `error.fields` được giữ lại trong `ApiError` để xử lý riêng.
3. Chỉ hiển thị **một** dòng `message` cho người dùng; đừng nhồi nhiều lỗi vào một chuỗi.
4. `data` phải đúng kiểu đã mô tả: **mảng là mảng**, không bọc thành `{ items: [...] }` (xem 4.3).
5. Body rỗng ở response `2xx` được chấp nhận (app trả `data = null`), nhưng với các endpoint có ghi `Response data`, backend **nên** trả object đầy đủ.

### 2.4. Thời gian chờ & độ trễ

* App timeout sau **15 giây** mỗi request (lỗi `TIMEOUT`, mã 408 phía client).
* Endpoint nào có thể chạy lâu (tổng hợp báo cáo, nhập hàng nhiều dòng) phải trả về dưới 15s; việc nặng nên đẩy sang job nền và trả kết quả tóm tắt.

### 2.5. Ngày giờ & tiền tệ

* **Ngày giờ:** ISO 8601 UTC, VD `"2026-12-01T08:30:00.000Z"`. Trường không có giá trị trả `null` (không trả chuỗi rỗng).
* **Tiền tệ:** số nguyên VNĐ (`number`), không format dấu chấm/phẩy (VD `12580000`).
* **Số lượng:** số nguyên ≥ 0. Backend làm tròn xuống nếu nhận số lẻ.

---

## 3. Phiên đăng nhập

App **không lưu token xuống thiết bị** (không AsyncStorage, không SecureStore). Token chỉ nằm trong RAM của tiến trình app.

Hệ quả backend phải thiết kế theo:

| Quy tắc | Chi tiết |
| :--- | :--- |
| Không có refresh token | App **không** gọi endpoint refresh. Không cần trả `refreshToken`; nếu có, app bỏ qua. |
| TTL access token | Khuyến nghị **12 giờ** (đủ một ca làm việc). Tối thiểu 8 giờ để không cắt ca giữa chừng. |
| Hết hạn / mở lại app | App khởi động lại là mất token → người dùng đăng nhập lại. Đây là hành vi mong đợi, **không** phải lỗi. |
| Đăng xuất | App chỉ xoá token trong RAM, **không** gọi API logout. Nếu cần thu hồi phía server, phải dựa vào TTL (hoặc bổ sung `POST /api/auth/logout` và chấp nhận app chưa gọi). |
| Khoá nhân viên | Khi `status = LOCKED`, backend phải từ chối cả request đang có token hợp lệ bằng `401` (hoặc `403`), không chỉ chặn lúc login. |
| Token chứa gì | Tối thiểu `sub` (user id), `role`, `branchId`. Backend **luôn** đọc quyền từ token/DB, không tin `branchId` client gửi. |
| Nhiều thiết bị | Cho phép; không cần vô hiệu token cũ khi đăng nhập thiết bị khác. |

---

## 4. Quy tắc phân quyền & nghiệp vụ cốt lõi

### 4.1. Phân quyền chi nhánh — **không có giá trị `ALL`**

App **không bao giờ** gửi `branchId=ALL`. Ở màn Đơn hàng, lựa chọn "Tất cả chi nhánh" được app lọc **phía client** trên dữ liệu đã tải; khi gọi API, app **bỏ trống** tham số `branchId`.

| Trường hợp | `branchId` gửi lên | Backend trả |
| :--- | :--- | :--- |
| `ADMIN`, xem toàn hệ thống | **không có** tham số | Dữ liệu **tất cả chi nhánh** |
| `ADMIN`, xem 1 chi nhánh | `"b1"` | Chỉ chi nhánh đó |
| `MANAGER` / `STAFF`, chi nhánh chính | **không có** tham số | Dữ liệu chi nhánh chính (`user.branchId`) |
| `MANAGER` / `STAFF`, chi nhánh được gán | ID có trong `user.branchIds` | Chỉ dữ liệu chi nhánh đó |
| `MANAGER` / `STAFF`, chi nhánh không được gán | ID không có trong `user.branchIds` | `403 FORBIDDEN` |

Quy ước chung: Admin bỏ trống để lấy toàn bộ; nhân viên bỏ trống để lấy chi nhánh chính. Nhân viên nhiều chi nhánh chỉ được yêu cầu đúng ID đã gán. `"ALL"` chỉ hợp lệ với Admin.

Endpoint ghi cũng kiểm tra chi nhánh đích có trong danh sách được gán; chi nhánh không được gán → `403 FORBIDDEN`.

### 4.2. Quy tắc tính nhân viên đang hoạt động

Mọi tài khoản nhân viên đã đăng nhập ứng dụng đều được tính đang hoạt động, không phụ thuộc chức danh Quản lý/Nhân viên hay cờ thu ngân. Server ghi `lastActiveAt` khi đăng nhập và cập nhật định kỳ khi ứng dụng đang mở. `isActive` là `true` nếu hoạt động gần nhất trong vòng 30 phút; Admin hệ thống không thuộc danh sách nhân viên.

### 4.3. Đồng bộ giá bán

`PATCH /api/products/:sku/price` cập nhật giá cho **toàn bộ chi nhánh** (mọi dòng tồn kho cùng `sku`) và chỉ áp dụng cho đơn tạo **sau** thời điểm lưu. Đơn cũ giữ giá tại thời điểm bán.

### 4.4. Phiếu kho & công thức tồn kho (quan trọng)

#### Trạng thái

```
PENDING ──► RECEIVED
   │
   ├──────► SHORTAGE
   └──────► CANCELLED
```

* `PENDING`: vừa tạo, **chưa** động vào tồn kho.
* `RECEIVED`: nhận đủ.
* `SHORTAGE`: nhận thiếu, có danh sách thiếu theo từng mặt hàng.
* `CANCELLED`: huỷ, **không** động vào tồn kho.
* `RECEIVED | SHORTAGE | CANCELLED` là **trạng thái cuối**. Mọi thao tác tiếp theo trên phiếu đó trả `409 CONFLICT` (mã `TRANSFER_ALREADY_PROCESSED`). Không có chuyển ngược, không có sửa phiếu sau khi xử lý.

#### Công thức cộng/trừ tồn kho

Chỉ chạy khi phiếu chuyển từ `PENDING` sang `RECEIVED` hoặc `SHORTAGE`, trong **một transaction** với việc đổi trạng thái.

| Loại phiếu | Trạng thái mới | Chi nhánh nhận (`toBranchId`) | Chi nhánh gửi (`fromBranchId`) |
| :--- | :--- | :--- | :--- |
| `IMPORT` | `RECEIVED` | `+ quantity` (từng dòng) | — (không có nguồn) |
| `TRANSFER` | `RECEIVED` | `+ quantity` | `− quantity` |
| `TRANSFER` | `SHORTAGE` | `+ receivedQuantity` = `quantity − missingQuantity` | `− quantity` (**số trên phiếu**) |
| Bất kỳ | `PENDING` / `CANCELLED` | không đổi | không đổi |

Giải thích nghiệp vụ:

* Chi nhánh gửi **đã xuất kho đủ số trên phiếu**, nên trừ đúng `quantity`, **không** trừ `receivedQuantity`. Hàng thiếu là hao hụt vận chuyển, không tự quay lại kho nguồn.
* Chi nhánh nhận chỉ cộng **số thực nhận**.
* `receivedQuantity` có thể bằng **0** (mất toàn bộ lô) — vẫn là `SHORTAGE` hợp lệ, chỉ cần tổng thiếu > 0.
* Tồn kho **không bao giờ âm**: nếu trừ vượt tồn, đặt về `0` và ghi log cảnh báo. (Chặn từ gốc: khi tạo phiếu `TRANSFER` phải kiểm tra tồn nguồn ≥ `quantity`.)

#### Cộng vào chi nhánh nhận khi chưa có dòng tồn kho

Nếu `toBranchId` chưa có dòng tồn kho cho mặt hàng đó, backend **tự tạo (upsert theo `branchId` + `sku`)** với `currentStock = 0` rồi mới cộng. Không được bỏ qua dòng đó.

#### Chống xử lý trùng (idempotency)

* App đã chặn double-tap phía client, nhưng backend **vẫn phải** chặn: dùng `UPDATE ... WHERE id = ? AND status = 'PENDING'` (hoặc `SELECT ... FOR UPDATE`).
* Nếu không còn `PENDING` → `409` + `error.code = "TRANSFER_ALREADY_PROCESSED"`, `error.message = "Phiếu kho này đã được xử lý."`
* Không được cộng/trừ tồn kho hai lần cho cùng một phiếu trong mọi tình huống (retry mạng, hai thiết bị bấm cùng lúc).

#### Chuẩn hoá payload báo thiếu

App gửi **đầy đủ mọi dòng** của phiếu, kể cả dòng thiếu `0`:

```json
{
  "shortageItems": [
    { "itemId": "i1", "itemName": "Áo thun...", "unit": "cái",
      "expectedQuantity": 24, "missingQuantity": 2, "receivedQuantity": 22 },
    { "itemId": "i2", "itemName": "Quần short...", "unit": "cái",
      "expectedQuantity": 12, "missingQuantity": 1, "receivedQuantity": 11 }
  ],
  "shortageNote": "Thùng hàng bị rách"
}
```

Backend **bắt buộc kiểm tra lại**, không tin số client:

1. `itemId` phải thuộc `note.items`; dòng lạ → `400 VALIDATION_ERROR`.
2. `0 ≤ missingQuantity ≤ expectedQuantity` và `expectedQuantity` = `quantity` trên phiếu.
3. `receivedQuantity` **tự tính** = `expectedQuantity − missingQuantity` (bỏ qua số client gửi nếu lệch).
4. Thiếu dòng nào thì coi `missingQuantity = 0` cho dòng đó.
5. Tổng `missingQuantity` = 0 → `400 VALIDATION_ERROR`, `message = "Chưa nhập số lượng thiếu cho mặt hàng nào."`
6. Lưu **đủ mọi dòng** vào `shortageItems` của phiếu (cả dòng thiếu 0) để chi nhánh gửi đối chiếu.

---

## 5. Chi tiết các API theo từng Service

### Service 1: Auth & Branch Service

#### `POST /api/auth/login`

**Request Body:**
```json
{ "email": "minhanh@cuahang.vn", "password": "123456" }
```

**Response `data`:**
```json
{
  "accessToken": "eyJhbGciOi...",
  "user": {
    "id": "st1",
    "name": "Nguyễn Minh Anh",
    "email": "minhanh@cuahang.vn",
    "role": "MANAGER",
    "staffRole": "Quản lý",
    "branchId": "b1",
    "branchIds": ["b1"]
  },
  "branches": [
    {
      "id": "b1",
      "name": "Chi nhánh Quận 1",
      "address": "123 Nguyễn Huệ, P. Bến Nghé, Q.1, TP.HCM",
      "isMainBranch": true
    }
  ]
}
```

Với tài khoản nhân viên, `user.branchId` là chi nhánh chính và `user.branchIds` là danh sách chi nhánh Admin đã phân công. Danh sách này cũng được trả bởi `GET /api/auth/me`; chi nhánh không nằm trong danh sách sẽ bị từ chối ở API.

* `user.role`: `"ADMIN"` (chủ hệ thống) | `"MANAGER"` (Quản lý chi nhánh) | `"STAFF"` (nhân viên). Mọi nhân viên đều có tài khoản đăng nhập (mật khẩu mặc định `123456`).
* `user.branchId`: **bắt buộc** với `MANAGER` và `STAFF`; với `ADMIN` có thể `null` (app tự chọn chi nhánh đầu tiên trong `branches`).
* `branches`: tài khoản Admin nhận toàn bộ danh mục; tài khoản nhân viên chỉ nhận các chi nhánh được phân công.
* Sai mật khẩu → `401`, `error.code = "INVALID_CREDENTIALS"`, message tiếng Việt hiển thị thẳng cho người dùng (VD "Email hoặc mật khẩu không đúng.").
* Tài khoản `LOCKED` → `403`, `error.code = "ACCOUNT_LOCKED"`.

#### `GET /api/auth/me`

**Response `data`:** object `User` như trên (dùng khi cần làm mới thông tin phiên).

#### `POST /api/auth/activity`

Ứng dụng gọi định kỳ khi phiên nhân viên đang mở để ghi nhận `lastActiveAt`. Nhân viên và Quản lý hoạt động trong 30 phút gần nhất được tính là đang hoạt động; tài khoản Admin không được tính vào danh sách nhân viên.

#### `GET /api/branches`

**Query Params (tuỳ chọn):** `all` (`true` | `1`) trả **toàn bộ** chi nhánh — dùng cho bộ chọn chi nhánh nhận khi chuyển hàng. Mặc định: System Admin thấy toàn bộ, tài khoản nhân viên chỉ thấy chi nhánh được phân công.

> `all=true` chỉ trả danh mục chi nhánh (tên/địa chỉ), **không** cấp quyền xem tồn kho, đơn hàng hay nhân viên của chi nhánh khác.

**Response `data`:** `Branch[]`.
```json
[{ "id": "b1", "name": "Chi nhánh Quận 1", "address": "...", "isMainBranch": true }]
```

---

### Service 2: Dashboard / Report Service

#### `GET /api/dashboard/overview`

**Query Params:**

| Tên | Kiểu | Bắt buộc | Ghi chú |
| :--- | :--- | :--- | :--- |
| `branchId` | string | Có | App **luôn** gửi id chi nhánh thật (không gửi `ALL`) |
| `period` | `TODAY` \| `THIS_WEEK` \| `THIS_MONTH` | Có | |

**Response `data`:**
```json
{
  "overview": {
    "todayRevenue": 12580000,
    "yesterdayRevenue": 10607000,
    "revenueChangePercent": 18.6,
    "todayOrderCount": 48,
    "activeStaffCount": 4,
    "lowStockItemCount": 5,
    "profitAmount": 320000,
    "profitIsEstimated": true
  },
  "orderCountDelta": 8
}
```

* Các trường doanh thu, đơn hàng, tồn kho và nhân viên được tổng hợp trực tiếp từ `orders`, `inventory`, `products` và `staff`, có lọc theo `branchId` và mốc thời gian.
* `revenueChangePercent`: làm tròn 1 chữ số thập phân; kỳ trước không có doanh thu → trả `100` nếu kỳ này có doanh thu, `0` nếu không.
* `activeStaffCount`: đếm theo quy tắc 4.2 và lọc theo chi nhánh.
* Lợi nhuận gộp được tính từ các dòng đơn hoàn tất: `thành tiền dòng đơn - (giá nhập gần nhất trước thời điểm bán × số lượng)`.
* Nếu chưa có giá nhập lịch sử phù hợp, dùng `products.cost_price` làm giá vốn dự phòng và `profitIsEstimated` trả `true`. `profitAmount` trả `null` nếu cả giá nhập lịch sử lẫn giá dự phòng đều thiếu.

#### `GET /api/dashboard/revenue-chart`

**Query Params:** `branchId` (bắt buộc), `days` (number, mặc định `7`)

**Response `data`:**
```json
[
  { "day": "06", "value": 8, "heightPercent": 55 },
  { "day": "12", "value": 14, "heightPercent": 88, "isActive": true }
]
```

* `value`: doanh thu hoàn tất theo **triệu VNĐ** (đã chia 1.000.000, có thể lẻ), tổng hợp từ `orders` theo từng ngày và chi nhánh.
* `heightPercent`: 0–100, tính theo ngày có doanh thu cao nhất trong kết quả; `isActive` đánh dấu cột hôm nay (tuỳ chọn).

---

### Service 3: Order Service

#### `GET /api/orders`

**Query Params (tuỳ chọn):** `branchId`, `period` (`TODAY` | `THIS_WEEK` | `THIS_MONTH`), `status` (`COMPLETED` | `PENDING` | `CANCELLED`), `cashierId`, `page`, `limit`

* `branchId` bỏ trống = chi nhánh chính với tài khoản nhân viên; nhân viên nhiều chi nhánh có thể chọn chi nhánh được gán. Bỏ trống = tất cả chi nhánh chỉ với `ADMIN`. App không gửi `ALL`.
* `status` bỏ trống = mọi trạng thái (app lọc "Tất cả" phía client, không gửi `ALL`).

**Response `data`:** **mảng** `Order[]` — không bọc object.

```json
[
  {
    "id": "o1",
    "code": "HD-20261128-001",
    "branchId": "b1",
    "cashierId": "st1",
    "cashierName": "Nguyễn Minh Anh",
    "customerName": "Khách lẻ",
    "customerPhone": "0903 111 222",
    "createdAt": "2026-11-28T03:42:00.000Z",
    "status": "COMPLETED",
    "totalAmount": 450000,
    "cancelReason": null,
    "items": [
      {
        "id": "p1",
        "name": "Áo thun thể thao nam Pro",
        "quantity": 1,
        "price": 300000,
        "total": 300000
      }
    ]
  }
]
```

* `items` **luôn là mảng** (đơn không có hàng trả `[]`, không trả `null`).
* Nếu backend phân trang, vẫn trả `data` là mảng của trang hiện tại; tổng số đặt trong `meta` của envelope (`meta` hiện app chưa dùng, không bắt buộc).
* `totalAmount` = tổng `items[].total` sau giảm giá (nếu có) — đơn vị VNĐ.

#### `GET /api/orders/:id`

**Response `data`:** object `Order`. Không tồn tại → `404 NOT_FOUND`.

#### `PATCH /api/orders/:id/cancel`

**Request Body:**
```json
{ "cancelReason": "Khách đổi ý, không lấy hàng" }
```

**Nghiệp vụ:**

* Cho phép huỷ khi `status = "COMPLETED"` **hoặc** `"PENDING"` (app hiển thị nút Huỷ cho mọi đơn chưa `CANCELLED`).
* Đơn `COMPLETED` khi huỷ phải **hoàn lại tồn kho** cho `branchId` của đơn (cộng lại `items[].quantity` theo `sku`), trong cùng transaction.
* Đơn đã `CANCELLED` → `409`, `error.code = "ORDER_ALREADY_CANCELLED"`.
* `cancelReason` rỗng → `400 VALIDATION_ERROR` (app luôn gửi lý do, nhưng chặn cho chắc).

**Response `data`:** object `Order` đã cập nhật (`status: "CANCELLED"`, `cancelReason`).

---

### Service 4: Inventory, Product, Purchase & Transfer Service

#### `GET /api/inventory`

**Query Params:** `branchId` (bỏ trống = chi nhánh chính với tài khoản nhân viên; Admin bỏ trống để xem tất cả; nhân viên chỉ được yêu cầu chi nhánh đã phân công)

**Response `data`:** mảng `InventoryItem[]`

```json
[
  {
    "id": "i1",
    "branchId": "b1",
    "sku": "SP-001",
    "name": "Áo thun thể thao nam Pro",
    "currentStock": 12,
    "minThreshold": 10,
    "unit": "cái",
    "price": 300000,
    "category": "Trang phục",
    "lastImportPrice": 150000,
    "barcode": "8936001234567",
    "isLowStock": false
  }
]
```

* `id`: **id của dòng tồn kho** (không phải id sản phẩm). Cùng một `sku` ở 3 chi nhánh là **3 `id` khác nhau**. Đây chính là giá trị app gửi làm `itemId` trong phiếu kho.
* `isLowStock` do server tính: `currentStock <= minThreshold`.
* `lastImportPrice` (nếu đã có phiếu nhập lưu giá) là giá nhập gần nhất tại chi nhánh.
* **Không cần** trả `imageUrl`: app map ảnh theo `sku` bằng bộ ảnh local (`src/constants/productImages.ts`). Trả thêm cũng không ảnh hưởng.
* `minThreshold` mặc định `10` khi tạo sản phẩm mới nếu không có cấu hình riêng.

#### `PATCH /api/products/:sku/price`

**Request Body:**
```json
{ "price": 320000 }
```

**Nghiệp vụ:** cập nhật `price` cho **mọi dòng tồn kho** cùng `sku` (toàn bộ chi nhánh). `price < 0` → `400`. SKU không tồn tại → `404`.

**Response:** envelope có `message` (app hiển thị Toast), `data` không bắt buộc.

#### `POST /api/purchase-receipts`

Phiếu nhập hàng từ nhà cung cấp. **Đây là nguồn tạo phiếu `IMPORT` trong màn "Phiếu kho"** — backend phải sinh một `StockTransferNote` để app hiển thị cùng các phiếu chuyển kho.

**Request Body:**
```json
{
  "code": "PN-0126",
  "branchId": "b1",
  "receiverName": "Quản lý Nguyễn · Quản lý",
  "note": "Hàng giao sáng thứ Sáu",
  "newProducts": [
    {
      "sku": "SP-011",
      "name": "Dây kháng lực",
      "category": "Dụng cụ tập",
      "unit": "bộ",
      "price": 250000,
      "barcode": "8936001239999"
    }
  ],
  "lines": [
    {
      "sku": "SP-011",
      "branchId": "b1",
      "quantity": 10,
      "importPrice": 150000,
      "expiryDate": "2027-12-31",
      "supplier": "Nhà phân phối FitPro"
    }
  ]
}
```

**Nghiệp vụ (một transaction):**

1. **Sản phẩm mới:** với mỗi `newProducts`, tạo sản phẩm và tạo dòng tồn kho `currentStock = 0` cho **mọi chi nhánh** (để chuyển kho về sau không lỗi thiếu dòng).
2. **Cộng tồn kho:** cộng `quantity` vào dòng tồn kho (`branchId` + `sku`) của chi nhánh nhận; chưa có dòng thì tạo với `currentStock = 0` rồi cộng.
3. **Sinh phiếu kho `IMPORT`** tương ứng, **trạng thái `RECEIVED`** (hàng đã về kho ngay, không qua bước chờ nhận):

   | Trường | Giá trị |
   | :--- | :--- |
   | `code` | chính `code` của phiếu nhập (VD `PN-0126`) |
   | `type` | `"IMPORT"` |
   | `status` | `"RECEIVED"` |
   | `fromBranchId` | `null` |
   | `toBranchId` | `branchId` |
   | `createdByName` | `receiverName` |
   | `handledByName` | `receiverName` |
   | `receiverName` | `receiverName` |
   | `note` | `note` |
   | `items` | một dòng cho mỗi `lines`, có thêm `expiryDate` nếu đã nhập hạn sử dụng |
   | `shortageItems` | `[]` |
   | `shortageNote` / `shortageReportedAt` | `null` |

4. **Không** cộng tồn kho lần thứ hai khi phiếu `IMPORT` ở trạng thái `RECEIVED` (công thức 4.4 chỉ chạy khi chuyển từ `PENDING`).

**Ràng buộc:**

* `code` **duy nhất toàn hệ thống**. Trùng → `409`, `error.code = "CODE_ALREADY_EXISTS"`, message "Mã phiếu này đã tồn tại." (App sinh mã dạng `PN-xxxx` phía client, có thể trùng khi nhiều máy nhập cùng lúc — nên chấp nhận retry với mã mới.)
* `lines` rỗng → `400 VALIDATION_ERROR`. `quantity <= 0` → `400`.
* `importPrice` là giá nhập thực tế theo đơn vị sản phẩm, bắt buộc lớn hơn `0`; backend lưu giá này cùng dòng phiếu để báo cáo lợi nhuận.
* `expiryDate` không bắt buộc; nếu có phải là ngày hợp lệ dạng `YYYY-MM-DD`, từ hôm nay trở đi. Cảnh báo được gửi khi còn không quá `EXPIRY_ALERT_DAYS` ngày (mặc định 30).
* `newProducts[].sku` đã tồn tại → `409` `SKU_ALREADY_EXISTS`, hoặc backend tự dùng sản phẩm cũ và chỉ cộng tồn (chọn một hành vi và ghi rõ trong tài liệu nội bộ; app hiện chặn trùng SKU phía client).
* Mọi `lines[].branchId` phải trùng `branchId` của phiếu; nếu khác → `400`.
* Phiếu nhập **phải xuất hiện** trong `GET /api/stock-transfers?branchId=...` ngay sau khi tạo.

**Response `data` (khuyến nghị):**
```json
{
  "receiptId": "pr1",
  "code": "PN-0126",
  "note": { "id": "t9", "code": "PN-0126", "type": "IMPORT", "status": "RECEIVED", "...": "..." }
}
```
App hiện chỉ dùng `message`; trả thêm `note` để màn Phiếu kho mở đúng phiếu vừa tạo.

Lưu ý: lưu phiếu nhập thành công sẽ **xoá mọi nháp** cùng `code` của chính tài khoản đang đăng nhập.

#### `PATCH /api/purchase-receipts/:id`

Sửa phiếu nhập đã lưu (nhập sai số lượng/giá). Tồn kho điều chỉnh **theo chênh lệch** so với lần lưu trước, nên tồn kho luôn khớp lần cập nhật cuối.

**Request Body:**
```json
{
  "receiverName": "Nguyễn Minh Anh",
  "note": "Đã kiểm lại hàng",
  "lines": [{ "itemId": "i1", "quantity": 7, "importPrice": 95000 }]
}
```

**Ràng buộc:**

* Chỉ phiếu `type = "IMPORT"` và `status = "RECEIVED"` mới sửa được; phiếu chuyển kho → `400`, phiếu chưa/đã xử lý khác → `409 RECEIPT_NOT_EDITABLE`.
* `lines` phải **đúng số mặt hàng đã có** trong phiếu (không thêm/bớt dòng), `itemId` phải thuộc phiếu, `quantity > 0`.
* `importPrice` tuỳ chọn: bỏ trống = giữ giá đã lưu (dùng cho tài khoản không có quyền giá); có giá trị thì lưu làm giá nhập mới nhất của sản phẩm.
* Tồn kho sau sửa = `tồn hiện tại + (quantity mới − quantity cũ)`; giảm quá tồn → `409 INSUFFICIENT_STOCK`.
* Cần quyền `import` và chi nhánh nhận thuộc chi nhánh được phân công.

**Response `data`:** `StockTransferNote` đã cập nhật (bỏ `importPrice` nếu tài khoản không có quyền giá).

#### `GET /api/purchase-drafts`

Nháp phiếu nhập của **tài khoản đang đăng nhập** — còn nguyên sau khi đăng xuất; nháp chỉ mất khi người dùng bấm Hủy hoặc lưu phiếu nhập xong.

**Response `data`:** `PurchaseDraft[]`, mới cập nhật trước.
```json
[
  {
    "id": "pd-1",
    "code": "PN-0126",
    "branchId": "b1",
    "createdByName": "Nguyễn Minh Anh",
    "updatedAt": "2026-12-03T09:48:29.000Z",
    "receiverName": "Nguyễn Minh Anh",
    "note": "Hàng giao sáng thứ Sáu",
    "lines": [
      { "key": "draft-0", "sku": "SP-001", "name": "Áo thun thể thao nam Pro", "unit": "cái", "stock": 5, "quantity": 2, "priceDigits": "90000", "supplier": "Công ty TNHH Nước giải khát Sài Gòn" }
    ]
  }
]
```

#### `PUT /api/purchase-drafts/:id`

Tạo hoặc cập nhật nháp (upsert, id do app sinh).

**Request Body:** `{ code, branchId, receiverName?, note?, lines }` — `lines` giữ nguyên cấu trúc dòng hàng của màn Nhập hàng.

**Ràng buộc:** `code` và `branchId` bắt buộc; `lines` 1…200 dòng; `branchId` phải thuộc chi nhánh được phân công → nếu không `403`.

**Response `data`:** `PurchaseDraft` đầy đủ như trên.

#### `DELETE /api/purchase-drafts/:id`

Xoá nháp của chính tài khoản (bấm Hủy). Không tìm thấy → `404`. Response `data: null`.

#### `GET /api/stock-transfers`

**Query Params:**

| Tên | Ghi chú |
| :--- | :--- |
| `branchId` | Bỏ trống = tất cả (chỉ `ADMIN`). Có giá trị = phiếu có `toBranchId === branchId` **hoặc** `fromBranchId === branchId` |
| `type` | Tuỳ chọn: `IMPORT` \| `TRANSFER` |
| `status` | Tuỳ chọn: `PENDING` \| `RECEIVED` \| `SHORTAGE` \| `CANCELLED` |

**Response `data`:** mảng `StockTransferNote[]`, sắp xếp `createdAt` giảm dần.

```json
[
  {
    "id": "t1",
    "code": "PCK-102",
    "type": "TRANSFER",
    "status": "PENDING",
    "fromBranchId": "b2",
    "toBranchId": "b1",
    "createdAt": "2026-11-28T02:30:00.000Z",
    "createdByName": "Phạm Gia Hân",
    "handlerName": "Trần Hoàng Nam",
    "receiverName": "Nguyễn Minh Anh",
    "handledByName": null,
    "note": "Bổ sung hàng trước cuối tuần",
    "items": [
      {
        "itemId": "i1",
        "itemName": "Áo thun thể thao nam Pro",
        "quantity": 10,
        "unit": "cái"
      }
    ],
    "shortageItems": [],
    "shortageNote": null,
    "shortageReportedAt": null
  }
]
```

Bảng trường:

| Trường | Kiểu | Ghi chú |
| :--- | :--- | :--- |
| `id` | string | |
| `code` | string | `PNK-xxx` (nhập), `PCK-xxx` (chuyển), `PN-xxxx` (nhập từ NCC) |
| `type` | `IMPORT` \| `TRANSFER` | |
| `status` | `PENDING` \| `RECEIVED` \| `SHORTAGE` \| `CANCELLED` | Xem 4.4 |
| `fromBranchId` | string \| null | `null` với `IMPORT` |
| `toBranchId` | string | |
| `createdAt` | ISO string | |
| `createdByName` | string | |
| `handlerName` | string \| null | Người chuyển hàng |
| `receiverName` | string \| null | Người nhận tại chi nhánh đích |
| `handledByName` | string \| null | Người bấm nhận / báo thiếu / huỷ |
| `items[].itemId` | string | **id dòng tồn kho** (`InventoryItem.id`), không phải id sản phẩm |
| `items[].quantity` | number | Số trên phiếu, > 0 |
| `shortageItems` | array | `[]` nếu không thiếu; đủ mọi dòng khi `SHORTAGE` |
| `shortageNote` | string \| null | |
| `shortageReportedAt` | ISO string \| null | |

> App hiển thị tên chi nhánh từ danh sách `branches` đã tải, không cần backend trả `fromBranchName`/`toBranchName`. Nếu có, app bỏ qua.

#### `POST /api/stock-transfers`

Tạo phiếu chuyển kho giữa hai chi nhánh.

**Request Body** (app gửi nguyên object phiếu, không có `id`/`createdAt`):
```json
{
  "code": "PCK-103",
  "type": "TRANSFER",
  "status": "PENDING",
  "fromBranchId": "b1",
  "toBranchId": "b2",
  "createdByName": "Quản lý Nguyễn",
  "handlerName": "Nguyễn Minh Anh",
  "receiverName": "Trần Hoàng Nam",
  "items": [
    { "itemId": "i1", "itemName": "Áo thun thể thao nam Pro", "quantity": 5, "unit": "cái" }
  ],
  "note": "Bổ sung hàng trước cuối tuần"
}
```

**Ràng buộc:**

* **Luôn tạo với `status = "PENDING"`.** Backend **bỏ qua** `status` client gửi (kể cả `RECEIVED`) — không cho tạo phiếu đã xử lý.
* `type` chỉ nhận `TRANSFER` ở endpoint này (`IMPORT` do `purchase-receipts` sinh ra).
* `fromBranchId` và `toBranchId` bắt buộc, **khác nhau**; cả hai phải tồn tại → nếu không `400`.
* `items` không rỗng; mỗi `itemId` phải là dòng tồn kho **thuộc `fromBranchId`** → nếu không `400 INVALID_ITEM`.
* `quantity > 0` và `<= currentStock` của dòng nguồn → nếu vượt `400 INSUFFICIENT_STOCK` (`fields` chỉ rõ `itemId`).
* `code` duy nhất → trùng `409 CODE_ALREADY_EXISTS`.
* **Không** đụng tồn kho ở bước này (kể cả "giữ hàng"). Tồn kho chỉ đổi khi `RECEIVED`/`SHORTAGE`.
* `MANAGER`/`STAFF` chỉ cần `fromBranchId` nằm trong danh sách chi nhánh được phân công; `toBranchId` có thể là **bất kỳ** chi nhánh nào của hệ thống (tồn kho đích chỉ cộng khi chính chi nhánh nhận xác nhận).

**Response `data`:** object `StockTransferNote` đầy đủ do server lưu (`id`, `createdAt`, `status: "PENDING"`).

#### `PATCH /api/stock-transfers/:id/receive`

Không body.

**Nghiệp vụ:** `PENDING → RECEIVED`; ghi `handledByName` (lấy từ user trong token, **không** nhận từ body); áp dụng công thức 4.4 (cộng `toBranchId` đủ `quantity`, trừ `fromBranchId` đủ `quantity` nếu `TRANSFER`).

* Phiếu không tồn tại → `404`.
* Không còn `PENDING` → `409 TRANSFER_ALREADY_PROCESSED`.
* `MANAGER`/`STAFF` không được phân công `toBranchId` → `403` (chỉ chi nhánh nhận được xác nhận).

**Response `data`:** `StockTransferNote` đã cập nhật.

#### `PATCH /api/stock-transfers/:id/report-shortage`

**Request Body:** xem 4.4 (chuẩn hoá payload báo thiếu).

**Nghiệp vụ:** `PENDING → SHORTAGE`; lưu `shortageItems` (đã chuẩn hoá), `shortageNote` (trim, tối đa 500 ký tự), `shortageReportedAt = now`, `handledByName` từ token; cộng `toBranchId` theo `receivedQuantity`, trừ `fromBranchId` đủ `quantity`.

* Không còn `PENDING` → `409 TRANSFER_ALREADY_PROCESSED`.
* Tổng thiếu = 0 → `400 VALIDATION_ERROR`.
* `missingQuantity` âm hoặc > `expectedQuantity` → `400` (app đã kẹp, backend vẫn phải chặn).

**Response `data`:** `StockTransferNote` đã cập nhật.

#### `PATCH /api/stock-transfers/:id/cancel`

Không body.

**Nghiệp vụ:** `PENDING → CANCELLED`, ghi `handledByName`. **Không** đổi tồn kho (vì chưa cộng/trừ gì ở `PENDING`).

* Không còn `PENDING` → `409 TRANSFER_ALREADY_PROCESSED` (phiếu đã nhận/đã báo thiếu không được huỷ).
* `MANAGER` chỉ huỷ phiếu thuộc chi nhánh mình.

**Response `data`:** `StockTransferNote` đã cập nhật.

---

### Service 5: Staff & Permission Service

#### `GET /api/staff`

**Query Params:** `branchId` (bỏ trống = chi nhánh chính với tài khoản nhân viên, tất cả với `ADMIN`; nhân viên nhiều chi nhánh được chọn trong các chi nhánh đã phân công)

Mọi tài khoản đăng nhập được xem danh sách nhân viên trong các chi nhánh mình được phân công. Các thao tác quản lý cần quyền `staff`.

**Response `data`:** mảng `Staff[]`

```json
[
  {
    "id": "st1",
    "branchId": "b1",
    "branchIds": ["b1", "b2"],
    "code": "NV001",
    "name": "Nguyễn Minh Anh",
    "phone": "090 123 4567",
    "email": "minhanh@cuahang.vn",
    "role": "Quản lý",
    "status": "ACTIVE",
    "isCashier": true,
    "lastActiveAt": "2026-12-01T08:00:00.000Z",
    "isActive": true,
    "joinedAt": "2026-01-17T02:00:00.000Z",
    "lastLoginAt": "2026-12-01T08:00:00.000Z",
    "lockReason": null,
    "permissions": {
      "orders": true,
      "products": true,
      "pricing": false,
      "import": true,
      "inventory": true,
      "revenue": true,
      "staff": true
    }
  }
]
```

* **Không trả `citizenId`** (CCCD) trong bất kỳ response danh sách hay chi tiết nào — chỉ nhận lúc tạo và lưu server-side.
* `isActive` server tính theo 4.2; `lastActiveAt`, `lastLoginAt`, `joinedAt`, `lockReason` trả `null` khi chưa có.
* `permissions` luôn đủ **7 khoá**: `orders`, `products`, `pricing`, `import`, `inventory`, `revenue`, `staff`. Thiếu khoá → app hiểu là `false`.
* Nhân viên và Quản lý mặc định có quyền nghiệp vụ cửa hàng, nhưng không xem giá bán. Chỉ Admin xem/chỉnh giá; Admin có thể cấp `pricing` cho Quản lý để xem/chỉnh giá bán danh mục dùng chung trên toàn hệ thống. Staff luôn bị chặn quyền giá và quyền xem danh sách nhân viên.

#### `POST /api/staff`

**Request Body:**
```json
{
  "branchId": "b1",
  "branchIds": ["b1", "b2"],
  "name": "Võ Thanh Hà",
  "phone": "090 123 4567",
  "citizenId": "079200012345",
  "email": "thanhha@cuahang.vn",
  "password": "******",
  "role": "Nhân viên",
  "isCashier": true,
  "permissions": {
    "orders": true,
    "products": true,
    "pricing": false,
    "import": true,
    "inventory": true,
    "revenue": true,
    "staff": false
  }
}
```

* `branchId` là chi nhánh chính; `branchIds` là danh sách chi nhánh làm việc, phải bao gồm chi nhánh chính. Chỉ Admin được gán nhiều chi nhánh.
* `password` **tuỳ chọn** (app cho phép bỏ trống): nếu trống, server sinh mật khẩu tạm và gửi email kích hoạt; **không** lưu mật khẩu rỗng.
* `citizenId` tuỳ chọn, chỉ dùng để lưu/đối soát, không trả lại.
* `email` duy nhất toàn hệ thống → trùng `409 EMAIL_ALREADY_EXISTS` + `fields.email`.
* `branchId` phải tồn tại → `400`.
* `role` chỉ nhận `"Quản lý"` hoặc `"Nhân viên"`; các vai trò cũ được chuẩn hoá thành `"Nhân viên"`.
* Quản lý và Nhân viên có quyền nghiệp vụ cửa hàng theo preset; chỉ Admin được cấp quyền xem/chỉnh giá cho Quản lý.

**Response `data`:** object `Staff` mới tạo, **bắt buộc có** `id`, `code`, `joinedAt`, `status`, `isCashier`, `isActive`, `permissions` — app dùng ngay để render dòng mới mà không gọi lại danh sách.

#### `PATCH /api/staff/:id`

**Request Body:** `{ "phone"?: string, "email"?: string, "name"?: string, "branchId"?: string, "branchIds"?: string[] }`

`branchIds` phải có ít nhất một chi nhánh và chứa `branchId` chính. Chỉ Admin được thay đổi phân công nhiều chi nhánh.

**Response `data`:** object `Staff` đã cập nhật (app dùng để thay dòng trong danh sách). Email trùng → `409 EMAIL_ALREADY_EXISTS`.

#### `PATCH /api/staff/:id/permissions`

**Request Body:** `{ "role": string, "permissions": StaffPermissions }`

Chỉ Admin được thay đổi vai trò hoặc quyền của nhân viên. Quản lý và nhân viên khác chỉ xem được cấu hình quyền hiện tại.

**Response `data`:** object `Staff` đã cập nhật.

#### `PATCH /api/staff/:id/lock`

**Request Body:** `{ "lockReason"?: string }`

**Nghiệp vụ:** `status = "LOCKED"`, lưu `lockReason` và đặt `isActive = false`. Token đang có của nhân viên đó phải bị từ chối ở request kế tiếp (`401`).

#### `PATCH /api/staff/:id/unlock`

Không body. **Nghiệp vụ:** `status = "ACTIVE"`, xoá `lockReason`.

#### `POST /api/staff/:id/reset-password`

Không body. **Nghiệp vụ:** gửi email đặt lại mật khẩu. **Response:** `message` để hiển thị Toast.

#### `DELETE /api/staff/:id`

**Nghiệp vụ:** soft-delete (đặt `status = "DELETED"`/`deletedAt`) để không mất `cashierName` trên đơn cũ; **không** xoá cứng bản ghi đơn hàng. Nhân viên đã xoá không xuất hiện trong `GET /api/staff`.

---

## 6. Bảng mã lỗi & HTTP status

| HTTP | `error.code` | Khi nào |
| :--- | :--- | :--- |
| `400` | `VALIDATION_ERROR` | Thiếu/sai trường, số lượng âm, tổng thiếu = 0, `lines` rỗng |
| `400` | `INVALID_ITEM` | `itemId` không thuộc phiếu / không thuộc chi nhánh nguồn |
| `400` | `INSUFFICIENT_STOCK` | Chuyển kho vượt tồn nguồn |
| `401` | `UNAUTHORIZED` | Thiếu/sai/hết hạn token — app tự đăng xuất |
| `401` | `INVALID_CREDENTIALS` | Sai email/mật khẩu ở `/login` |
| `403` | `FORBIDDEN` | `MANAGER` thao tác ngoài chi nhánh mình |
| `403` | `ACCOUNT_LOCKED` | Tài khoản bị khoá |
| `404` | `NOT_FOUND` | Không tìm thấy đơn/phiếu/nhân viên/SKU |
| `409` | `TRANSFER_ALREADY_PROCESSED` | Phiếu không còn `PENDING` |
| `409` | `CODE_ALREADY_EXISTS` | Trùng `code` phiếu nhập/chuyển |
| `409` | `ORDER_ALREADY_CANCELLED` | Huỷ đơn đã huỷ |
| `409` | `EMAIL_ALREADY_EXISTS` | Trùng email nhân viên |
| `409` | `SKU_ALREADY_EXISTS` | Trùng SKU sản phẩm mới |
| `500` | `INTERNAL_ERROR` | Lỗi không lường trước (không trả stack trace) |

`error.message` phải là **tiếng Việt, câu hoàn chỉnh**, vì app hiển thị thẳng cho người dùng cuối.

---

## 7. Checklist nghiệm thu (backend tự kiểm trước khi bàn giao)

- [ ] `GET` request **không** bị từ chối vì thiếu `Content-Type`.
- [ ] Preflight `OPTIONS` trả 204 và CORS đúng origin → bản Expo Web gọi được.
- [ ] `branchId` bỏ trống trả toàn hệ thống cho `ADMIN`; `MANAGER` luôn bị giới hạn chi nhánh mình.
- [ ] Không endpoint nào yêu cầu giá trị `ALL`.
- [ ] `GET /api/orders`, `/api/inventory`, `/api/stock-transfers`, `/api/staff`, `/api/branches` trả **mảng** trong `data`.
- [ ] Tạo phiếu chuyển → tồn kho **không đổi**; nhận hàng → đích `+quantity`, nguồn `−quantity`.
- [ ] Báo thiếu 2/24 → đích `+22`, nguồn `−24`; gọi lại `receive`/`report-shortage` → `409`, tồn kho **không** đổi lần hai.
- [ ] Nhận hàng ở chi nhánh chưa có dòng tồn kho → dòng mới được tạo với tồn = số nhận.
- [ ] Nhập hàng từ NCC → có phiếu `IMPORT`/`RECEIVED` xuất hiện trong `GET /api/stock-transfers`, và tồn kho chỉ cộng **một lần**.
- [ ] `POST /api/stock-transfers` với `status: "RECEIVED"` vẫn lưu thành `PENDING`.
- [ ] Mọi response `Staff` có `id`, `code`, `joinedAt`, `permissions`, `status`, `isActive`; không lộ `citizenId`.
- [ ] Response lỗi có `error.message` tiếng Việt, không trả HTML/stack trace.
- [ ] Mọi endpoint trả dưới 15s.

---

## 8. Ghi chú thay đổi so với bản trước

Bản này sửa các điểm dễ gây lệch khi tích hợp:

1. **Trạng thái phiếu:** nêu rõ chỉ `PENDING` mới xử lý được, trạng thái cuối, `409 TRANSFER_ALREADY_PROCESSED`, chống cộng tồn hai lần.
2. **Công thức tồn kho:** bảng rõ đích/nguồn cho `IMPORT`/`TRANSFER`, `RECEIVED`/`SHORTAGE`/`CANCELLED`; nguồn trừ theo **số trên phiếu**, đích cộng theo **số thực nhận**, upsert dòng tồn kho đích.
3. **Bỏ `ALL`:** app không gửi `branchId=ALL`; bỏ trống = tất cả (chỉ `ADMIN`), gửi `"ALL"` được coi như bỏ trống.
4. **Phiên đăng nhập:** token chỉ trong RAM, không refresh, TTL khuyến nghị 12h, khoá nhân viên phải chặn cả token đang hiệu lực.
5. **Phiếu nhập trong Phiếu kho:** `POST /api/purchase-receipts` phải sinh `StockTransferNote` `type=IMPORT`, `status=RECEIVED`, `itemId` là id dòng tồn kho, không cộng tồn lần hai.
6. **`POST /api/stock-transfers`:** luôn ép `PENDING`, validate nguồn/đích, `itemId` thuộc chi nhánh nguồn, chặn vượt tồn, trùng `code`.
7. **Huỷ đơn:** cho phép huỷ cả đơn `COMPLETED` và phải hoàn tồn kho.
8. **Nhân viên:** `password` tuỳ chọn, không trả `citizenId`, response phải đủ trường app cần.
9. **Chuẩn chung:** `Content-Type` chỉ khi có body, bắt buộc CORS, timeout 15s, `success:false` trên `2xx` là lỗi, `data` mảng không bọc object, không cần `imageUrl` (ảnh map theo `sku`).
10. **Thêm bảng mã lỗi** và **checklist nghiệm thu** để backend tự kiểm.

## 9. Thông báo trong ứng dụng

Các endpoint yêu cầu đăng nhập; dữ liệu luôn được giới hạn theo `auth.id`, vì vậy tài khoản chỉ đọc và cập nhật thông báo của chính mình.

| Method | Path | Mô tả |
|---|---|---|
| GET | `/api/notifications?limit=50` | Trả danh sách mới nhất và số chưa đọc; `limit` từ 1 đến 100. |
| PATCH | `/api/notifications/:id/read` | Đánh dấu một thông báo đã đọc; gọi lặp lại vẫn thành công nếu thông báo thuộc tài khoản. |
| PATCH | `/api/notifications/read-all` | Đánh dấu tất cả thông báo của tài khoản đã đọc. |
| DELETE | `/api/notifications` | Xoá đúng các thông báo được chọn; body `{ "ids": [...] }` (1–100 mã, chỉ thông báo của tài khoản); trả `{ "data": { "removed": n } }`. |

Backend tự xoá thông báo **đã đọc** khi quá hạn lưu, tính từ `read_at`:
chuyển kho (`STOCK_TRANSFER`), phiếu nhập kho (`STOCK_IMPORT`), cảnh báo hạn
dùng (`EXPIRY`) và cập nhật giá bán (`PRICE_UPDATE`) 30 ngày, đổi quyền nhân
viên (`STAFF_PERMISSION`) 90 ngày, huỷ hàng hết hạn (`EXPIRED_DISPOSAL`) 180 ngày. Job chạy mỗi giờ trong service `identity`. Thông báo **chưa đọc**
không bao giờ bị xoá tự động. Không có phiếu dọn dẹp, không gửi thông báo hỏi
và không có thao tác từ chối.

Response `GET` có dạng `{ "data": { "items": [], "unreadCount": 0 } }`. Mỗi item có `id`, `type`, `title`, `message`, `isRead`, `createdAt` và các trường điều hướng tùy chọn `targetPath`, `entityType`, `entityId`. Phiếu chuyển kho tạo thông báo cho nhân viên đang hoạt động thuộc cả chi nhánh gửi và nhận khi phiếu được tạo, nhận hàng, báo thiếu hoặc huỷ; các thông báo này mở tab Phiếu kho. Mọi thông báo gửi tới tài khoản nhân viên đều có bản sao gửi tới Admin hệ thống. Khi lưu phiếu nhập kho, nhân viên đang hoạt động ở chi nhánh nhận hàng và Admin nhận thông báo `STOCK_IMPORT` nêu mã phiếu, số đơn vị và số mặt hàng; thông báo mở màn Lịch sử nhập hàng. Khi giá bán trong danh mục được đổi, mọi tài khoản nhân viên đang hoạt động và Admin nhận thông báo `PRICE_UPDATE` nêu tên sản phẩm, giá cũ và giá mới. Khi quyền hoặc vai trò nhân viên được đổi, nhân viên nhận thông báo liệt kê quyền thay đổi và các chi nhánh áp dụng; Admin nhận bản sao có nêu tên nhân viên liên quan. Việc đọc thông báo được theo dõi riêng trên từng tài khoản.
