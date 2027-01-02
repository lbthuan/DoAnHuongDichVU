# SOAP hoá đơn điện tử (giả lập) — `/soap/invoice`

Dịch vụ `integration` mô phỏng nhà cung cấp hoá đơn điện tử theo đặc tả (mục 2.7 và 5.2).
Chưa nối nhà cung cấp thật (MISA/Viettel…): `INVOICE_PROVIDER` chỉ nhận `mock`.

## Endpoint (qua Gateway cổng 5000)

| Method | Đường dẫn | Quyền | Mô tả |
|---|---|---|---|
| GET | `/soap/invoice?wsdl` | Công khai | Trả tài liệu WSDL 1.1 (`text/xml`). Thiếu `?wsdl` trả 400 `soap:Fault`. |
| POST | `/soap/invoice` | Công khai | Nhận XML `InvoiceRequest`, trả XML `InvoiceResponse` (200) hoặc `soap:Fault` (400). |
| GET | `/api/v1/integrations/invoices/logs` | Admin | Danh sách log đồng bộ, lọc `?status=SYNCED\|FAILED`, phân trang `?page=&size=`. |
| GET | `/api/v1/integrations/invoices/logs/:id` | Admin | Chi tiết 1 log kèm `requestXml` / `responseXml`. |

Mỗi lần gọi `POST /soap/invoice` được ghi vào bảng `invoice_sync_logs`. Gọi lại cùng
`idempotencyKey` trả lại đúng `invoiceId` đã cấp và không ghi thêm log.

## File XML mẫu

- `backend/docs/soap-samples/invoice-request.xml` — đơn hợp lệ (2 dòng hàng, tổng 255000).
- `backend/docs/soap-samples/invoice-request-invalid.xml` — đơn lỗi: thiếu `orderId`, `quantity` = 0
  → trả `soap:Fault`.

## Gửi thử bằng curl

Bật backend trước: `cd backend && npm start` (Gateway cổng 5000). Chạy các lệnh dưới từ thư mục gốc
dự án (Windows dùng `curl.exe`, Git Bash dùng `curl`).

**1. Lấy WSDL**

```bash
curl -s "http://localhost:5000/soap/invoice?wsdl"
```

**2. Gửi đơn hợp lệ**

```bash
curl -s -X POST "http://localhost:5000/soap/invoice" \
  -H "Content-Type: text/xml; charset=utf-8" \
  --data-binary @backend/docs/soap-samples/invoice-request.xml
```

Kết quả mong đợi (HTTP 200, `Content-Type: text/xml`; mã hoá đơn ngẫu nhiên theo năm):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:inv="http://chainstore.local/soap/invoice">
  <soapenv:Body>
    <inv:InvoiceResponse>
      <inv:invoiceId>EINV-2026-48213</inv:invoiceId>
      <inv:taxCode>0312345678</inv:taxCode>
      <inv:status>SYNCED</inv:status>
    </inv:InvoiceResponse>
  </soapenv:Body>
</soapenv:Envelope>
```

Gửi lại đúng file trên (cùng `idempotencyKey`) sẽ nhận lại đúng `invoiceId` cũ.

**3. Gửi đơn lỗi**

```bash
curl -s -i -X POST "http://localhost:5000/soap/invoice" \
  -H "Content-Type: text/xml; charset=utf-8" \
  --data-binary @backend/docs/soap-samples/invoice-request-invalid.xml
```

Kết quả mong đợi (HTTP 400):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
  <soapenv:Body>
    <soapenv:Fault>
      <faultcode>soapenv:Client</faultcode>
      <faultstring>Dữ liệu InvoiceRequest không hợp lệ: Thiếu orderId. quantity phải là số nguyên dương.</faultstring>
    </soapenv:Fault>
  </soapenv:Body>
</soapenv:Envelope>
```

**4. Xem log (cần token Admin)**

```bash
TOKEN=$(curl -s -X POST "http://localhost:5000/api/v1/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@storeops.vn","password":"123456"}' \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).data.accessToken))")

curl -s "http://localhost:5000/api/v1/integrations/invoices/logs?status=FAILED&page=1&size=5" \
  -H "Authorization: Bearer $TOKEN"
```

Chi tiết 1 log kèm XML gửi/nhận: `GET /api/v1/integrations/invoices/logs/<id>` (hoặc bấm **Xem XML**
ở trang **Log hoá đơn** trên web-app).

## Quy tắc dữ liệu `InvoiceRequest`

| Thẻ | Bắt buộc | Ràng buộc |
|---|---|---|
| `idempotencyKey` | Có | Tối đa 64 ký tự |
| `orderId` | Có | Tối đa 40 ký tự |
| `totalAmount` | Có | Số không âm |
| `items/item` | Ít nhất 1 | Mỗi dòng có `sku`, `quantity` (số nguyên dương), `price` (số không âm) |
