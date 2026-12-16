import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError } from '../src/utils/errors.mjs';
import {
  listInventoryAlerts,
  mapAlertRow,
  resolveAlertStoreId,
} from '../src/v1/inventory.v1.routes.mjs';

const ADMIN = { role: 'ADMIN', staffId: null };
const MANAGER_B1 = {
  role: 'MANAGER',
  staffRole: 'Quản lý',
  staffId: 'nv1',
  branchId: 'b1',
  branchIds: ['b1'],
};

const ROWS = [
  {
    id: 'i1',
    branch_id: 'b1',
    store_name: 'Chi nhánh Quận 1',
    sku: 'SP-001',
    quantity: 5,
    updated_at: '2026-12-15T08:00:00.000Z',
    name: 'Nước suối Aquafina 500ml',
    category: 'Đồ uống',
    unit: 'chai',
    barcode: '8934683014011',
    min_threshold: 12,
  },
  {
    id: 'i2',
    branch_id: 'b1',
    store_name: 'Chi nhánh Quận 1',
    sku: 'SP-002',
    quantity: 18,
    updated_at: '2026-12-15T08:00:00.000Z',
    name: 'Coca-Cola lon 320ml',
    category: 'Đồ uống',
    unit: 'lon',
    barcode: null,
    min_threshold: 18,
  },
  {
    id: 'i3',
    branch_id: 'b2',
    store_name: 'Chi nhánh Quận 3',
    sku: 'SP-003',
    quantity: 10,
    updated_at: '2026-12-15T08:00:00.000Z',
    name: 'Trà xanh không độ 500ml',
    category: 'Đồ uống',
    unit: 'chai',
    barcode: null,
    min_threshold: 20,
  },
  {
    id: 'i4',
    branch_id: 'b2',
    store_name: 'Chi nhánh Quận 3',
    sku: 'SP-004',
    quantity: 30,
    updated_at: '2026-12-15T08:00:00.000Z',
    name: 'Cà phê sữa lon 235ml',
    category: 'Đồ uống',
    unit: 'lon',
    barcode: null,
    min_threshold: 8,
  },
];

const filterRows = (sql, params) => {
  let rows = ROWS.filter((row) => row.quantity <= row.min_threshold);
  if (sql.includes('i.branch_id = ?')) {
    rows = rows.filter((row) => row.branch_id === params[0]);
  }
  return rows;
};

const createMemoryDb = () => ({
  async get(sql, ...params) {
    if (sql.includes('COUNT(*) AS total')) {
      return { total: filterRows(sql, params).length };
    }
    return null;
  },
  async all(sql, ...params) {
    return filterRows(sql, params).sort(
      (a, b) =>
        b.min_threshold - b.quantity - (a.min_threshold - a.quantity) ||
        a.sku.localeCompare(b.sku)
    );
  },
});

test('M13: Admin xem cảnh báo tồn thấp của mọi chi nhánh', async () => {
  const result = await listInventoryAlerts(createMemoryDb(), ADMIN);
  assert.equal(result.meta.total, 3);
  assert.deepEqual(
    result.data.map((row) => row.sku),
    ['SP-003', 'SP-001', 'SP-002']
  );
  assert.equal(result.data.find((row) => row.sku === 'SP-001').shortageQuantity, 7);
  assert.equal(result.data.find((row) => row.sku === 'SP-002').shortageQuantity, 0);
});

test('M13: Manager chỉ thấy cảnh báo chi nhánh mình', async () => {
  const result = await listInventoryAlerts(createMemoryDb(), MANAGER_B1);
  assert.equal(result.meta.total, 2);
  assert.ok(result.data.every((row) => row.storeId === 'b1'));
});

test('M13: Manager xin chi nhánh khác hoặc ALL bị chặn 403', async () => {
  await assert.rejects(
    () => listInventoryAlerts(createMemoryDb(), MANAGER_B1, { storeId: 'b2' }),
    (err) => err instanceof AppError && err.status === 403
  );
  await assert.rejects(
    () => listInventoryAlerts(createMemoryDb(), MANAGER_B1, { storeId: 'ALL' }),
    (err) => err instanceof AppError && err.status === 403
  );
});

test('M13: Admin lọc theo storeId và meta phân trang được chuẩn hoá', async () => {
  const result = await listInventoryAlerts(createMemoryDb(), ADMIN, {
    storeId: 'b2',
    page: 2,
    size: 1000,
  });
  assert.equal(result.meta.total, 1);
  assert.equal(result.meta.page, 2);
  assert.equal(result.meta.size, 100);
  assert.equal(result.data[0].storeId, 'b2');
});

test('M13: resolveAlertStoreId và mapAlertRow tính đúng số còn thiếu', () => {
  assert.equal(resolveAlertStoreId(ADMIN, ''), null);
  assert.equal(resolveAlertStoreId(ADMIN, 'b2'), 'b2');
  assert.equal(resolveAlertStoreId(MANAGER_B1, ''), 'b1');
  assert.equal(resolveAlertStoreId(MANAGER_B1, 'b1'), 'b1');

  assert.deepEqual(
    mapAlertRow({
      id: 'i9',
      branch_id: 'b1',
      sku: 'SP-009',
      quantity: 14,
      updated_at: null,
      name: 'Sữa đậu nành',
      category: 'Sữa & trứng',
      unit: 'hộp',
      barcode: null,
      min_threshold: 10,
    }),
    {
      inventoryId: 'i9',
      storeId: 'b1',
      storeName: null,
      productId: 'SP-009',
      sku: 'SP-009',
      name: 'Sữa đậu nành',
      category: 'Sữa & trứng',
      unit: 'hộp',
      barcode: null,
      quantity: 14,
      minQuantity: 10,
      shortageQuantity: 0,
      updatedAt: null,
    }
  );
});
