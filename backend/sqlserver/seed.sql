-- =====================================================================
--  Store Manager — dữ liệu seed cho SQL Server (database: StoreApp)
--  Sinh từ backend/db/store.db. Chạy SAU schema.sql:
--    sqlcmd -S 127.0.0.1,1433 -E -d StoreApp -i backend/sqlserver/seed.sql
--  Thời gian dùng DATEADD(..., SYSUTCDATETIME()) để dữ liệu demo luôn mới.
-- =====================================================================

SET NOCOUNT ON;
GO

BEGIN TRANSACTION;
GO

-- branches (3 dòng)
INSERT INTO dbo.branches (id, name, address, is_main_branch) VALUES (N'b1', N'Chi nhánh Quận 1', N'123 Nguyễn Huệ, P. Bến Nghé, Q.1, TP.HCM', 1);
INSERT INTO dbo.branches (id, name, address, is_main_branch) VALUES (N'b2', N'Chi nhánh Quận 3', N'45 Võ Văn Tần, P.6, Q.3, TP.HCM', 0);
INSERT INTO dbo.branches (id, name, address, is_main_branch) VALUES (N'b3', N'Chi nhánh Thủ Đức', N'78 Võ Văn Ngân, TP. Thủ Đức, TP.HCM', 0);
GO

-- products (20 dòng)
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-001', N'Nước suối Aquafina 500ml', N'Đồ uống', N'chai', 8000, N'8934683014011', 12, N'sp-001.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-002', N'Coca-Cola lon 320ml', N'Đồ uống', N'lon', 12000, N'8935049500110', 18, N'sp-002.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-003', N'Trà xanh không độ 500ml', N'Đồ uống', N'chai', 11000, N'8936222100011', 10, N'sp-003.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-004', N'Cà phê sữa lon 235ml', N'Đồ uống', N'lon', 15000, NULL, 8, N'sp-004.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-005', N'Sting dâu 330ml', N'Đồ uống', N'lon', 12000, N'8935049500325', 15, N'sp-005.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-006', N'Sữa tươi TH true MILK 220ml', N'Sữa & trứng', N'hộp', 10000, NULL, 12, N'sp-006.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-007', N'Sữa chua Vinamilk 100g', N'Sữa & trứng', N'hộp', 7000, N'8936024001234', 10, N'sp-007.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-008', N'Trứng gà hộp 10 quả', N'Sữa & trứng', N'hộp', 32000, NULL, 10, N'sp-008.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-009', N'Sữa đậu nành Fami 200ml', N'Sữa & trứng', N'hộp', 8000, NULL, 10, N'sp-009.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-010', N'Mì Hảo Hảo tôm chua cay 75g', N'Thực phẩm', N'gói', 5000, N'8934563380011', 20, N'sp-010.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-011', N'Mì Omachi bò 80g', N'Thực phẩm', N'gói', 9000, NULL, 15, N'sp-011.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-012', N'Xúc xích Vissan 100g', N'Thực phẩm', N'gói', 14000, NULL, 8, N'sp-012.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-013', N'Bánh mì sandwich 340g', N'Thực phẩm', N'gói', 26000, NULL, 8, N'sp-013.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-014', N'Khoai tây chiên Lay''s 40g', N'Bánh kẹo', N'gói', 10000, N'8934673001234', 12, N'sp-014.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-015', N'Bánh quy Oreo 137g', N'Bánh kẹo', N'gói', 18000, NULL, 10, N'sp-015.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-016', N'Snack Oishi tôm 40g', N'Bánh kẹo', N'gói', 9000, NULL, 12, N'sp-016.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-017', N'Nước mắm Nam Ngư 300ml', N'Gia vị', N'chai', 22000, NULL, 8, N'sp-017.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-018', N'Dầu ăn Tường An 300ml', N'Gia vị', N'chai', 28000, NULL, 8, N'sp-018.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-019', N'Khăn giấy Bless You 100 tờ', N'Hóa phẩm', N'gói', 16000, NULL, 6, N'sp-019.jpg');
INSERT INTO dbo.products (sku, name, category, unit, price, barcode, min_threshold, image_file) VALUES (N'SP-020', N'Nước rửa tay Lifebuoy 200ml', N'Hóa phẩm', N'chai', 30000, NULL, 12, N'sp-020.jpg');
GO

-- inventory (44 dòng)
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i1', N'b1', N'SP-001', 24, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i2', N'b1', N'SP-002', 36, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i3', N'b1', N'SP-003', 18, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i4', N'b1', N'SP-004', 12, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i5', N'b1', N'SP-005', 30, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i6', N'b1', N'SP-006', 20, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i7', N'b1', N'SP-007', 16, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i8', N'b1', N'SP-008', 9, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i9', N'b1', N'SP-009', 14, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i10', N'b1', N'SP-010', 40, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i11', N'b1', N'SP-011', 25, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i12', N'b1', N'SP-012', 3, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i13', N'b1', N'SP-013', 6, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i14', N'b1', N'SP-014', 28, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i15', N'b1', N'SP-015', 15, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i16', N'b1', N'SP-016', 22, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i17', N'b1', N'SP-017', 11, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i18', N'b1', N'SP-018', 7, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i19', N'b1', N'SP-019', 0, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i20', N'b1', N'SP-020', 18, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i21', N'b2', N'SP-001', 18, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i22', N'b2', N'SP-002', 24, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i23', N'b2', N'SP-003', 12, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i24', N'b2', N'SP-005', 20, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i25', N'b2', N'SP-006', 15, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i26', N'b2', N'SP-007', 12, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i27', N'b2', N'SP-008', 14, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i28', N'b2', N'SP-009', 12, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i29', N'b2', N'SP-010', 26, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i30', N'b2', N'SP-011', 16, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i31', N'b2', N'SP-014', 16, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i32', N'b2', N'SP-015', 12, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i33', N'b2', N'SP-019', 9, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i34', N'b2', N'SP-020', 14, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i35', N'b3', N'SP-001', 14, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i36', N'b3', N'SP-002', 20, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i37', N'b3', N'SP-004', 10, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i38', N'b3', N'SP-005', 18, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i39', N'b3', N'SP-006', 15, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i40', N'b3', N'SP-010', 30, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i41', N'b3', N'SP-011', 18, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i42', N'b3', N'SP-013', 12, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i43', N'b3', N'SP-016', 14, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
INSERT INTO dbo.inventory (id, branch_id, sku, quantity, updated_at) VALUES (N'i44', N'b3', N'SP-020', 15, DATEADD(MINUTE, -35, SYSUTCDATETIME()));
GO

-- orders (11 dòng)
INSERT INTO dbo.orders (id, code, branch_id, cashier_id, cashier_name, customer_name, customer_phone, status, total_amount, cancel_reason, cancelled_at, created_at) VALUES (N'o1', N'HD-20261202-001', N'b1', N'st1', N'Nguyễn Minh Anh', N'Khách lẻ', NULL, N'COMPLETED', 20000, NULL, NULL, DATEADD(MINUTE, -281, SYSUTCDATETIME()));
INSERT INTO dbo.orders (id, code, branch_id, cashier_id, cashier_name, customer_name, customer_phone, status, total_amount, cancel_reason, cancelled_at, created_at) VALUES (N'o2', N'HD-20261202-002', N'b1', N'st2', N'Trần Hoàng Nam', N'Chị Thu Hà', N'0912 888 777', N'PENDING', 21000, NULL, NULL, DATEADD(MINUTE, -288, SYSUTCDATETIME()));
INSERT INTO dbo.orders (id, code, branch_id, cashier_id, cashier_name, customer_name, customer_phone, status, total_amount, cancel_reason, cancelled_at, created_at) VALUES (N'o3', N'HD-20261202-003', N'b1', N'st1', N'Nguyễn Minh Anh', N'Anh Quốc Bảo', NULL, N'COMPLETED', 48000, NULL, NULL, DATEADD(MINUTE, -333, SYSUTCDATETIME()));
INSERT INTO dbo.orders (id, code, branch_id, cashier_id, cashier_name, customer_name, customer_phone, status, total_amount, cancel_reason, cancelled_at, created_at) VALUES (N'o4', N'HD-20261202-004', N'b1', N'st2', N'Trần Hoàng Nam', N'Khách lẻ', NULL, N'CANCELLED', 10000, N'Khách đổi ý, không lấy hàng', DATEADD(MINUTE, -371, SYSUTCDATETIME()), DATEADD(MINUTE, -371, SYSUTCDATETIME()));
INSERT INTO dbo.orders (id, code, branch_id, cashier_id, cashier_name, customer_name, customer_phone, status, total_amount, cancel_reason, cancelled_at, created_at) VALUES (N'o5', N'HD-20261201-018', N'b1', N'st1', N'Nguyễn Minh Anh', N'Anh Duy Khánh', NULL, N'COMPLETED', 42000, NULL, NULL, DATEADD(MINUTE, -1263, SYSUTCDATETIME()));
INSERT INTO dbo.orders (id, code, branch_id, cashier_id, cashier_name, customer_name, customer_phone, status, total_amount, cancel_reason, cancelled_at, created_at) VALUES (N'o6', N'HD-20261129-011', N'b1', N'st2', N'Trần Hoàng Nam', N'Chị Mai Linh', N'0938 444 555', N'COMPLETED', 27000, NULL, NULL, DATEADD(MINUTE, -4338, SYSUTCDATETIME()));
INSERT INTO dbo.orders (id, code, branch_id, cashier_id, cashier_name, customer_name, customer_phone, status, total_amount, cancel_reason, cancelled_at, created_at) VALUES (N'o7', N'HD-20261126-007', N'b1', N'st1', N'Nguyễn Minh Anh', N'Khách lẻ', NULL, N'COMPLETED', 60000, NULL, NULL, DATEADD(MINUTE, -8873, SYSUTCDATETIME()));
INSERT INTO dbo.orders (id, code, branch_id, cashier_id, cashier_name, customer_name, customer_phone, status, total_amount, cancel_reason, cancelled_at, created_at) VALUES (N'o8', N'HD-20261120-004', N'b1', N'st1', N'Nguyễn Minh Anh', N'Anh Tấn Phát', NULL, N'COMPLETED', 52000, NULL, NULL, DATEADD(MINUTE, -17198, SYSUTCDATETIME()));
INSERT INTO dbo.orders (id, code, branch_id, cashier_id, cashier_name, customer_name, customer_phone, status, total_amount, cancel_reason, cancelled_at, created_at) VALUES (N'o9', N'HD-20261202-021', N'b2', N'st5', N'Phạm Gia Hân', N'Khách lẻ', NULL, N'COMPLETED', 11000, NULL, NULL, DATEADD(MINUTE, -308, SYSUTCDATETIME()));
INSERT INTO dbo.orders (id, code, branch_id, cashier_id, cashier_name, customer_name, customer_phone, status, total_amount, cancel_reason, cancelled_at, created_at) VALUES (N'o10', N'HD-20261202-022', N'b2', N'st5', N'Phạm Gia Hân', N'Anh Hoài An', NULL, N'PENDING', 28000, NULL, NULL, DATEADD(MINUTE, -378, SYSUTCDATETIME()));
INSERT INTO dbo.orders (id, code, branch_id, cashier_id, cashier_name, customer_name, customer_phone, status, total_amount, cancel_reason, cancelled_at, created_at) VALUES (N'o11', N'HD-20261202-031', N'b3', N'st6', N'Đỗ Nhật Minh', N'Khách lẻ', NULL, N'COMPLETED', 40000, NULL, NULL, DATEADD(MINUTE, -388, SYSUTCDATETIME()));
GO

-- order_items (15 dòng)
INSERT INTO dbo.order_items (id, order_id, sku, name, quantity, price, total) VALUES (N'oi-1', N'o1', N'SP-006', N'Sữa tươi TH true MILK 220ml', 1, 10000, 10000);
INSERT INTO dbo.order_items (id, order_id, sku, name, quantity, price, total) VALUES (N'oi-2', N'o1', N'SP-010', N'Mì Hảo Hảo tôm chua cay 75g', 2, 5000, 10000);
INSERT INTO dbo.order_items (id, order_id, sku, name, quantity, price, total) VALUES (N'oi-3', N'o2', N'SP-012', N'Xúc xích Vissan 100g', 1, 14000, 14000);
INSERT INTO dbo.order_items (id, order_id, sku, name, quantity, price, total) VALUES (N'oi-4', N'o2', N'SP-007', N'Sữa chua Vinamilk 100g', 1, 7000, 7000);
INSERT INTO dbo.order_items (id, order_id, sku, name, quantity, price, total) VALUES (N'oi-5', N'o3', N'SP-002', N'Coca-Cola lon 320ml', 4, 12000, 48000);
INSERT INTO dbo.order_items (id, order_id, sku, name, quantity, price, total) VALUES (N'oi-6', N'o4', N'SP-014', N'Khoai tây chiên Lay''s 40g', 1, 10000, 10000);
INSERT INTO dbo.order_items (id, order_id, sku, name, quantity, price, total) VALUES (N'oi-7', N'o5', N'SP-005', N'Sting dâu 330ml', 2, 12000, 24000);
INSERT INTO dbo.order_items (id, order_id, sku, name, quantity, price, total) VALUES (N'oi-8', N'o5', N'SP-015', N'Bánh quy Oreo 137g', 1, 18000, 18000);
INSERT INTO dbo.order_items (id, order_id, sku, name, quantity, price, total) VALUES (N'oi-9', N'o6', N'SP-011', N'Mì Omachi bò 80g', 3, 9000, 27000);
INSERT INTO dbo.order_items (id, order_id, sku, name, quantity, price, total) VALUES (N'oi-10', N'o7', N'SP-020', N'Nước rửa tay Lifebuoy 200ml', 2, 30000, 60000);
INSERT INTO dbo.order_items (id, order_id, sku, name, quantity, price, total) VALUES (N'oi-11', N'o8', N'SP-013', N'Bánh mì sandwich 340g', 2, 26000, 52000);
INSERT INTO dbo.order_items (id, order_id, sku, name, quantity, price, total) VALUES (N'oi-12', N'o9', N'SP-003', N'Trà xanh không độ 500ml', 1, 11000, 11000);
INSERT INTO dbo.order_items (id, order_id, sku, name, quantity, price, total) VALUES (N'oi-13', N'o10', N'SP-018', N'Dầu ăn Tường An 300ml', 1, 28000, 28000);
INSERT INTO dbo.order_items (id, order_id, sku, name, quantity, price, total) VALUES (N'oi-14', N'o11', N'SP-016', N'Snack Oishi tôm 40g', 2, 9000, 18000);
INSERT INTO dbo.order_items (id, order_id, sku, name, quantity, price, total) VALUES (N'oi-15', N'o11', N'SP-017', N'Nước mắm Nam Ngư 300ml', 1, 22000, 22000);
GO

-- stock_transfers (5 dòng)
INSERT INTO dbo.stock_transfers (id, code, type, status, from_branch_id, to_branch_id, created_by_name, handler_name, receiver_name, handled_by_name, note, shortage_note, shortage_reported_at, created_at) VALUES (N't1', N'PCK-102', N'TRANSFER', N'PENDING', N'b2', N'b1', N'Phạm Gia Hân', N'Trần Hoàng Nam', N'Nguyễn Minh Anh', NULL, N'Bổ sung hàng cho chi nhánh Quận 1 trước cuối tuần.', NULL, NULL, DATEADD(MINUTE, -353, SYSUTCDATETIME()));
INSERT INTO dbo.stock_transfers (id, code, type, status, from_branch_id, to_branch_id, created_by_name, handler_name, receiver_name, handled_by_name, note, shortage_note, shortage_reported_at, created_at) VALUES (N't2', N'PNK-012', N'IMPORT', N'PENDING', NULL, N'b1', N'Lê Bảo Trâm', NULL, NULL, NULL, N'Nhập từ nhà cung cấp Vinamilk & Unilever.', NULL, NULL, DATEADD(MINUTE, -433, SYSUTCDATETIME()));
INSERT INTO dbo.stock_transfers (id, code, type, status, from_branch_id, to_branch_id, created_by_name, handler_name, receiver_name, handled_by_name, note, shortage_note, shortage_reported_at, created_at) VALUES (N't3', N'PCK-101', N'TRANSFER', N'CANCELLED', N'b1', N'b3', N'Đỗ Nhật Minh', NULL, NULL, N'Quản lý Nguyễn', N'Số lượng tồn chi nhánh Quận 1 không đủ để chuyển.', NULL, NULL, DATEADD(MINUTE, -2943, SYSUTCDATETIME()));
INSERT INTO dbo.stock_transfers (id, code, type, status, from_branch_id, to_branch_id, created_by_name, handler_name, receiver_name, handled_by_name, note, shortage_note, shortage_reported_at, created_at) VALUES (N't4', N'PNK-011', N'IMPORT', N'RECEIVED', NULL, N'b1', N'Lê Bảo Trâm', NULL, NULL, N'Quản lý Nguyễn', NULL, NULL, NULL, DATEADD(MINUTE, -6083, SYSUTCDATETIME()));
INSERT INTO dbo.stock_transfers (id, code, type, status, from_branch_id, to_branch_id, created_by_name, handler_name, receiver_name, handled_by_name, note, shortage_note, shortage_reported_at, created_at) VALUES (N't5', N'PNK-010', N'IMPORT', N'RECEIVED', NULL, N'b1', N'Lê Bảo Trâm', NULL, NULL, N'Quản lý Nguyễn', NULL, NULL, NULL, DATEADD(MINUTE, -13328, SYSUTCDATETIME()));
GO

-- stock_transfer_items (8 dòng)
SET IDENTITY_INSERT dbo.stock_transfer_items ON;
INSERT INTO dbo.stock_transfer_items (id, transfer_id, item_id, item_name, quantity, unit) VALUES (1, N't1', N'i21', N'Nước suối Aquafina 500ml', 10, N'chai');
INSERT INTO dbo.stock_transfer_items (id, transfer_id, item_id, item_name, quantity, unit) VALUES (2, N't1', N'i24', N'Sting dâu 330ml', 5, N'lon');
INSERT INTO dbo.stock_transfer_items (id, transfer_id, item_id, item_name, quantity, unit) VALUES (3, N't2', N'i8', N'Trứng gà hộp 10 quả', 24, N'hộp');
INSERT INTO dbo.stock_transfer_items (id, transfer_id, item_id, item_name, quantity, unit) VALUES (4, N't2', N'i19', N'Khăn giấy Bless You 100 tờ', 12, N'gói');
INSERT INTO dbo.stock_transfer_items (id, transfer_id, item_id, item_name, quantity, unit) VALUES (5, N't3', N'i13', N'Bánh mì sandwich 340g', 5, N'gói');
INSERT INTO dbo.stock_transfer_items (id, transfer_id, item_id, item_name, quantity, unit) VALUES (6, N't4', N'i14', N'Khoai tây chiên Lay''s 40g', 15, N'gói');
INSERT INTO dbo.stock_transfer_items (id, transfer_id, item_id, item_name, quantity, unit) VALUES (7, N't4', N'i20', N'Nước rửa tay Lifebuoy 200ml', 20, N'chai');
INSERT INTO dbo.stock_transfer_items (id, transfer_id, item_id, item_name, quantity, unit) VALUES (8, N't5', N'i10', N'Mì Hảo Hảo tôm chua cay 75g', 60, N'gói');
SET IDENTITY_INSERT dbo.stock_transfer_items OFF;
GO

-- stock_transfer_shortage_lines (0 dòng)
-- (không có dòng)
GO

-- staff (6 dòng)
INSERT INTO dbo.staff (id, branch_id, code, name, phone, email, role, status, is_cashier, is_logged_in_pos, last_active_pos_at, joined_at, last_login_at, lock_reason, deleted_at) VALUES (N'st1', N'b1', N'NV001', N'Nguyễn Minh Anh', N'090 123 4567', N'minhanh@cuahang.vn', N'Quản lý', N'ACTIVE', 1, 1, DATEADD(MINUTE, -37, SYSUTCDATETIME()), DATEADD(MINUTE, -458303, SYSUTCDATETIME()), DATEADD(MINUTE, -37, SYSUTCDATETIME()), NULL, NULL);
INSERT INTO dbo.staff (id, branch_id, code, name, phone, email, role, status, is_cashier, is_logged_in_pos, last_active_pos_at, joined_at, last_login_at, lock_reason, deleted_at) VALUES (N'st2', N'b1', N'NV002', N'Trần Hoàng Nam', N'091 234 5678', N'hoangnam@cuahang.vn', N'Nhân viên', N'ACTIVE', 1, 1, DATEADD(MINUTE, -45, SYSUTCDATETIME()), DATEADD(MINUTE, -181823, SYSUTCDATETIME()), DATEADD(MINUTE, -45, SYSUTCDATETIME()), NULL, NULL);
INSERT INTO dbo.staff (id, branch_id, code, name, phone, email, role, status, is_cashier, is_logged_in_pos, last_active_pos_at, joined_at, last_login_at, lock_reason, deleted_at) VALUES (N'st3', N'b1', N'NV003', N'Lê Ngọc Mai', N'093 345 6789', N'ngocmai@cuahang.vn', N'Nhân viên', N'ACTIVE', 0, 0, NULL, DATEADD(MINUTE, -181823, SYSUTCDATETIME()), NULL, NULL, NULL);
INSERT INTO dbo.staff (id, branch_id, code, name, phone, email, role, status, is_cashier, is_logged_in_pos, last_active_pos_at, joined_at, last_login_at, lock_reason, deleted_at) VALUES (N'st4', N'b1', N'NV004', N'Phạm Tuấn Anh', N'094 456 7890', N'tuananh@cuahang.vn', N'Nhân viên', N'LOCKED', 1, 0, NULL, DATEADD(MINUTE, -181823, SYSUTCDATETIME()), DATEADD(MINUTE, -12818, SYSUTCDATETIME()), N'Nghỉ phép dài ngày, tạm khoá tài khoản', NULL);
INSERT INTO dbo.staff (id, branch_id, code, name, phone, email, role, status, is_cashier, is_logged_in_pos, last_active_pos_at, joined_at, last_login_at, lock_reason, deleted_at) VALUES (N'st5', N'b2', N'NV101', N'Phạm Gia Hân', N'090 911 1222', N'giahan@cuahang.vn', N'Quản lý', N'ACTIVE', 1, 1, DATEADD(MINUTE, -40, SYSUTCDATETIME()), DATEADD(MINUTE, -181823, SYSUTCDATETIME()), DATEADD(MINUTE, -40, SYSUTCDATETIME()), NULL, NULL);
INSERT INTO dbo.staff (id, branch_id, code, name, phone, email, role, status, is_cashier, is_logged_in_pos, last_active_pos_at, joined_at, last_login_at, lock_reason, deleted_at) VALUES (N'st6', N'b3', N'NV201', N'Đỗ Nhật Minh', N'091 833 3444', N'nhatminh@cuahang.vn', N'Nhân viên', N'ACTIVE', 1, 1, DATEADD(MINUTE, -100, SYSUTCDATETIME()), DATEADD(MINUTE, -181823, SYSUTCDATETIME()), DATEADD(MINUTE, -100, SYSUTCDATETIME()), NULL, NULL);
GO

-- staff_permissions (42 dòng)
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st1', N'orders', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st1', N'products', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st1', N'pricing', 0);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st1', N'import', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st1', N'inventory', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st1', N'revenue', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st1', N'staff', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st2', N'orders', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st2', N'products', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st2', N'pricing', 0);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st2', N'import', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st2', N'inventory', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st2', N'revenue', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st2', N'staff', 0);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st3', N'orders', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st3', N'products', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st3', N'pricing', 0);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st3', N'import', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st3', N'inventory', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st3', N'revenue', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st3', N'staff', 0);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st4', N'orders', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st4', N'products', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st4', N'pricing', 0);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st4', N'import', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st4', N'inventory', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st4', N'revenue', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st4', N'staff', 0);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st5', N'orders', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st5', N'products', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st5', N'pricing', 0);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st5', N'import', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st5', N'inventory', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st5', N'revenue', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st5', N'staff', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st6', N'orders', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st6', N'products', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st6', N'pricing', 0);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st6', N'import', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st6', N'inventory', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st6', N'revenue', 1);
INSERT INTO dbo.staff_permissions (staff_id, permission, enabled) VALUES (N'st6', N'staff', 0);
GO

-- accounts (7 dòng)
INSERT INTO dbo.accounts (user_id, staff_id, name, email, password_hash, role, branch_id) VALUES (N'u1', NULL, N'Quản lý Nguyễn', N'admin@storeops.vn', N'scrypt$46febfd3a4233173f0b4cc7bf6dd5c75$cd16ead3c402e3c2c58d37b35ce8dfe40222455a899a796740eed309cb2367b71fc190aa1baf7cc5cdb3aa0cb4600c53de8c8796025e13dc3d1d2a0ce79d74ef', N'ADMIN', N'b1');
INSERT INTO dbo.accounts (user_id, staff_id, name, email, password_hash, role, branch_id) VALUES (N'st1', N'st1', N'Nguyễn Minh Anh', N'minhanh@cuahang.vn', N'scrypt$46febfd3a4233173f0b4cc7bf6dd5c75$cd16ead3c402e3c2c58d37b35ce8dfe40222455a899a796740eed309cb2367b71fc190aa1baf7cc5cdb3aa0cb4600c53de8c8796025e13dc3d1d2a0ce79d74ef', N'MANAGER', N'b1');
INSERT INTO dbo.accounts (user_id, staff_id, name, email, password_hash, role, branch_id) VALUES (N'st2', N'st2', N'Trần Hoàng Nam', N'hoangnam@cuahang.vn', N'scrypt$46febfd3a4233173f0b4cc7bf6dd5c75$cd16ead3c402e3c2c58d37b35ce8dfe40222455a899a796740eed309cb2367b71fc190aa1baf7cc5cdb3aa0cb4600c53de8c8796025e13dc3d1d2a0ce79d74ef', N'STAFF', N'b1');
INSERT INTO dbo.accounts (user_id, staff_id, name, email, password_hash, role, branch_id) VALUES (N'st3', N'st3', N'Lê Ngọc Mai', N'ngocmai@cuahang.vn', N'scrypt$46febfd3a4233173f0b4cc7bf6dd5c75$cd16ead3c402e3c2c58d37b35ce8dfe40222455a899a796740eed309cb2367b71fc190aa1baf7cc5cdb3aa0cb4600c53de8c8796025e13dc3d1d2a0ce79d74ef', N'STAFF', N'b1');
INSERT INTO dbo.accounts (user_id, staff_id, name, email, password_hash, role, branch_id) VALUES (N'st4', N'st4', N'Phạm Tuấn Anh', N'tuananh@cuahang.vn', N'scrypt$46febfd3a4233173f0b4cc7bf6dd5c75$cd16ead3c402e3c2c58d37b35ce8dfe40222455a899a796740eed309cb2367b71fc190aa1baf7cc5cdb3aa0cb4600c53de8c8796025e13dc3d1d2a0ce79d74ef', N'STAFF', N'b1');
INSERT INTO dbo.accounts (user_id, staff_id, name, email, password_hash, role, branch_id) VALUES (N'st5', N'st5', N'Phạm Gia Hân', N'giahan@cuahang.vn', N'scrypt$46febfd3a4233173f0b4cc7bf6dd5c75$cd16ead3c402e3c2c58d37b35ce8dfe40222455a899a796740eed309cb2367b71fc190aa1baf7cc5cdb3aa0cb4600c53de8c8796025e13dc3d1d2a0ce79d74ef', N'MANAGER', N'b2');
INSERT INTO dbo.accounts (user_id, staff_id, name, email, password_hash, role, branch_id) VALUES (N'st6', N'st6', N'Đỗ Nhật Minh', N'nhatminh@cuahang.vn', N'scrypt$46febfd3a4233173f0b4cc7bf6dd5c75$cd16ead3c402e3c2c58d37b35ce8dfe40222455a899a796740eed309cb2367b71fc190aa1baf7cc5cdb3aa0cb4600c53de8c8796025e13dc3d1d2a0ce79d74ef', N'STAFF', N'b3');
GO

-- dashboard_overviews (3 dòng)
INSERT INTO dbo.dashboard_overviews (period, today_revenue, yesterday_revenue, revenue_change_percent, today_order_count, active_staff_count, low_stock_item_count, profit_amount, order_count_delta) VALUES (N'TODAY', 12580000, 10607000, 18.6, 48, 4, 5, 3240000, 8);
INSERT INTO dbo.dashboard_overviews (period, today_revenue, yesterday_revenue, revenue_change_percent, today_order_count, active_staff_count, low_stock_item_count, profit_amount, order_count_delta) VALUES (N'THIS_WEEK', 78450000, 71200000, 10.2, 312, 4, 5, 19860000, 26);
INSERT INTO dbo.dashboard_overviews (period, today_revenue, yesterday_revenue, revenue_change_percent, today_order_count, active_staff_count, low_stock_item_count, profit_amount, order_count_delta) VALUES (N'THIS_MONTH', 342900000, 318400000, 7.7, 1286, 4, 5, 88420000, 64);
GO

-- revenue_points (7 dòng)
SET IDENTITY_INSERT dbo.revenue_points ON;
INSERT INTO dbo.revenue_points (id, day_label, value, height_percent, is_active, position) VALUES (1, N'06', 8, 55, 0, 0);
INSERT INTO dbo.revenue_points (id, day_label, value, height_percent, is_active, position) VALUES (2, N'07', 11, 70, 0, 1);
INSERT INTO dbo.revenue_points (id, day_label, value, height_percent, is_active, position) VALUES (3, N'08', 7, 45, 0, 2);
INSERT INTO dbo.revenue_points (id, day_label, value, height_percent, is_active, position) VALUES (4, N'09', 13, 80, 0, 3);
INSERT INTO dbo.revenue_points (id, day_label, value, height_percent, is_active, position) VALUES (5, N'10', 10, 62, 0, 4);
INSERT INTO dbo.revenue_points (id, day_label, value, height_percent, is_active, position) VALUES (6, N'11', 16, 95, 0, 5);
INSERT INTO dbo.revenue_points (id, day_label, value, height_percent, is_active, position) VALUES (7, N'12', 14, 88, 1, 6);
SET IDENTITY_INSERT dbo.revenue_points OFF;
GO

COMMIT TRANSACTION;
GO

PRINT N'StoreApp: đã nạp dữ liệu seed.';
GO
