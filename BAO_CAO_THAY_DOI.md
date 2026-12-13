# Báo cáo thay đổi

Ngày: 13/12/2026 · Nhánh: `main` · Phạm vi: các thay đổi từ commit `84a4584` tới nay.

## 1. Kiến trúc backend

- Tách backend Node/SQL Server thành **API Gateway + 7 service**: identity, catalog, inventory, order, loyalty, integration, report. Gateway định tuyến theo nhóm endpoint, service nội bộ chỉ bind `127.0.0.1` cổng 5001–5007.
- **Chỉ dùng cổng 5000** theo đặc tả: bỏ hoàn toàn cổng 4000 và biến `PORT`; gateway đọc `GATEWAY_PORT` (mặc định 5000). App trỏ `EXPO_PUBLIC_API_URL` vào cổng 5000.
- Gateway bind theo `HOST` trong `backend/.env` (`0.0.0.0` để điện thoại trong LAN gọi được), in rõ `bind theo HOST=… · cổng 5000` khi khởi động.
- Các alias cũ `/api/v1/*` và `/soap/*` trả `501 NOT_IMPLEMENTED` vì tham số lệch đặc tả.

## 2. Thông báo

| Thay đổi | Chi tiết |
|---|---|
| Hạn lưu tự động | Chỉ xoá thông báo **đã đọc** quá hạn: chuyển kho/phiếu nhập/cảnh báo hạn dùng/đổi giá 30 ngày, đổi quyền nhân viên 90 ngày, huỷ hàng hết hạn 180 ngày. Bỏ cơ chế phiếu dọn dẹp và bảng `cleanup_*`. |
| Xoá theo lựa chọn | Bỏ `DELETE /api/notifications/read` (xoá mọi thông báo đã đọc). Thêm `DELETE /api/notifications` với body `{ "ids": [...] }` (1–100 mã, chỉ thông báo của chính tài khoản). Màn Thông báo có chế độ chọn, "Chọn tất cả", nút "Xoá" có xác nhận. |
| Đổi giá bán | `PATCH /api/products/:sku/price` sinh thông báo `PRICE_UPDATE` cho nhân viên mọi chi nhánh và Admin, nêu giá cũ → giá mới. Giá không đổi thì không gửi. |
| Nhập kho | Lưu phiếu nhập sinh thông báo `STOCK_IMPORT` cho nhân viên chi nhánh nhận hàng và Admin, mở màn Lịch sử nhập hàng. |

## 3. Nhập hàng

- **Xác nhận trước khi ghi phiếu**: hộp thoại nêu số mặt hàng, số đơn vị, tổng tiền, chi nhánh; nêu rõ "tồn kho sẽ tăng ngay".
- **Tồn kho khớp server**: sau khi lưu, app tải lại tồn kho thật (id dòng, ngưỡng cảnh báo). Ngưỡng sản phẩm mới = 10 như server. Tab Tồn kho tải lại mỗi lần mở.
- **Hai màn riêng** thay cho danh sách trộn:
  - *Lịch sử nhập hàng*: chỉ phiếu đã nhập kho, nhãn "Đã nhập kho", xem/sửa phiếu, tìm kiếm, tổng số phiếu/đơn vị/tiền.
  - *Nháp phiếu nhập*: phiếu làm dở, nhãn "Chưa nhập kho", nhập tiếp hoặc huỷ.
- Đã kiểm tra thật: tạo phiếu 7 → tồn 7; sửa 9 → tồn 9; sửa 4 → tồn 4; số lượng 0 bị từ chối; lô hạn dùng đi theo đúng.

## 3b. Hủy hàng hết hạn (dọn kho)

- Màn Hủy hàng hết hạn nối với `POST /api/inventory/expired-disposals`: gửi chi nhánh, SKU, số lượng cần hủy và 1–5 ảnh minh chứng dạng base64. **Không cần chọn lô.**
- Server chặn số lượng vượt tồn kho nên tồn không bao giờ âm, rồi tự trừ các lô còn hàng (lô quá hạn trước, rồi hạn gần nhất); tồn cũ không thuộc lô nào vẫn hủy được. Bản ghi hủy để `lot_id`/`expiry_date` trống khi không dùng lô cụ thể (hai cột này nay cho phép NULL).
- Có hộp xác nhận trước khi ghi. Sau khi lưu: trừ tồn kho, tải lại danh sách, gửi thông báo `EXPIRED_DISPOSAL` cho nhân viên chi nhánh và Admin.
- **Lịch sử hủy hàng** (`/disposal-history`): danh sách phiếu đã hủy của chi nhánh, tìm theo mã phiếu/tên hàng/SKU, xem ảnh minh chứng của từng phiếu (`/disposal-evidence`).
- **Nháp hủy hàng** (`/disposal-drafts`): lưu theo tài khoản trên server (`expired_disposal_drafts`), còn sau khi đăng xuất; bấm "Làm tiếp" để mở lại số lượng và ghi chú, hoặc xoá nháp. Thoát giữa chừng tự lưu nháp; ghi phiếu hủy xong thì nháp tự xoá. Ảnh minh chứng không lưu trong nháp, phải thêm lại.
- Hai lối vào "Lịch sử hủy" và "Nháp hủy (n)" nằm ở tab Tồn kho, ngay dưới thẻ tổng quan.
- Đã kiểm tra thật API nháp: lưu nháp `200` (kèm tên hàng, chi nhánh), danh sách trả đúng, tài khoản khác không thấy nháp của nhau, xoá `200`; số lượng 0 bị từ chối `400`.
- Đã kiểm tra thật: tồn 10 có lô 10, hủy 4 → tồn 6 và lô 6; tồn 5 không có lô, hủy 2 → tồn 3, không lỗi; hủy 50 khi tồn 10 bị từ chối `409`; thiếu ảnh bị từ chối `400`; phiếu `HHH-…` có trong lịch sử hủy.

## 4. Xác nhận các thao tác quan trọng

Có hộp thoại xác nhận trước khi: đồng bộ giá bán, lưu/cập nhật phiếu nhập, nhận hàng hoặc huỷ phiếu kho, tạo phiếu chuyển kho, tạo nhân viên, lưu phân quyền, mở khoá tài khoản, xoá nhân viên, huỷ nháp.

## 5. API thay đổi

| Endpoint | Trạng thái |
|---|---|
| `DELETE /api/notifications` | Mới — xoá các thông báo được chọn (body `ids`) |
| `DELETE /api/notifications/read` | Bỏ |
| `PATCH /api/products/:sku/price` | Giữ nguyên, thêm thông báo `PRICE_UPDATE` |
| `POST /api/purchase-receipts` | Giữ nguyên, thêm thông báo `STOCK_IMPORT` |
| `/api/v1/*`, `/soap/*` | Trả `501`, dùng `/api/...` |

## 6. Kiểm tra đã chạy

- `npm test` (backend): 21/21 pass. `tsc --noEmit` (frontend): 0 lỗi.
- Kiểm tra thật qua API với stack chạy: health 7/7 service qua cổng 5000, cổng 4000 đóng; xoá thông báo theo `ids` (xoá 1, giữ 1); thông báo đổi giá; thông báo nhập kho tới Admin và Quản lý chi nhánh; phiếu nhập cập nhật tồn kho đúng.
- Dữ liệu kiểm thử (sản phẩm, phiếu, thông báo) đã xoá khỏi database.

## 7. Chưa làm / giới hạn

- **Xoá sản phẩm**: chưa có API và chưa có màn hình.
- **Giao diện**: các màn mới (chọn thông báo, lịch sử nháp, hộp thoại xác nhận) mới qua typecheck, chưa được duyệt bằng mắt trên thiết bị.
- **Điện thoại trong LAN**: cần mở firewall cổng 5000 và giữ `HOST=0.0.0.0`.

## 8. Commit trong đợt này

```
178bf35 refactor(backend): tách API Gateway và 7 service theo kiến trúc SOA
715e442 feat(notifications): tự xoá thông báo đã đọc theo hạn lưu
ed1a19a refactor(gateway): chỉ dùng cổng 5000 theo đặc tả
bd6945a feat(notifications): chọn thông báo để xoá thay vì xoá tất cả
6d80da6 feat(catalog): thông báo khi cập nhật giá bán
7600927 feat(ui): xác nhận trước thao tác quan trọng
e4c7e3d fix(purchase): giữ tồn kho khớp server sau khi lưu phiếu nhập
c3eee7b feat(purchase): tách màn lịch sử nhập hàng và màn nháp phiếu nhập
bb2161b feat(notifications): thông báo khi lưu phiếu nhập kho
```
