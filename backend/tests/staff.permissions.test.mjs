import test from 'node:test';
import assert from 'node:assert/strict';
import { list as listInventory, setPrice } from '../src/services/inventory.service.mjs';
import { updatePermissions } from '../src/services/staff.service.mjs';

const employee = {
  id: 'manager-1',
  role: 'MANAGER',
  staffRole: 'Quản lý',
  staffId: 'staff-1',
  branchId: 'branch-1',
  branchIds: ['branch-1'],
};

const priceDb = (pricingEnabled) => {
  const runs = [];
  return {
    runs,
    async all(sql) {
      if (sql.includes('FROM branches')) {
        return [{ id: 'branch-1', name: 'Chi nhánh 1', address: 'Q1', is_main_branch: 1 }];
      }
      if (sql.includes('FROM accounts')) return [{ user_id: 'acc-1' }];
      return [];
    },
    async get(sql) {
      if (sql.includes('staff_permissions')) return { enabled: pricingEnabled ? 1 : 0 };
      if (sql.includes('FROM products')) {
        return {
          sku: 'SP-001',
          name: 'Sản phẩm',
          category: 'Khác',
          unit: 'cái',
          price: 1000,
          min_threshold: 10,
          image_file: 'sp-001.jpg',
        };
      }
      return null;
    },
    async run(sql, ...params) {
      runs.push({ sql, params });
      return { changes: 1 };
    },
  };
};

test('non-admin employees cannot change another employee permissions', async () => {
  await assert.rejects(
    updatePermissions({}, employee, 'staff-2', {
      role: 'Nhân viên',
      permissions: { orders: false },
    }),
    { code: 'FORBIDDEN' }
  );
});

test('Manager cannot adjust shared prices without Admin-granted permission', async () => {
  await assert.rejects(setPrice(priceDb(false), employee, 'SP-001', { price: 1000 }), {
    code: 'FORBIDDEN',
  });
});

test('Manager can adjust shared prices when Admin grants pricing permission', async () => {
  const result = await setPrice(priceDb(true), employee, 'SP-001', { price: 2500 });
  assert.equal(result.data.price, 2500);
});

test('Staff cannot adjust prices even when a stale permission row is enabled', async () => {
  await assert.rejects(
    setPrice(priceDb(true), { ...employee, role: 'STAFF', staffRole: 'Nhân viên' }, 'SP-001', {
      price: 1000,
    }),
    { code: 'FORBIDDEN' }
  );
});

test('Staff inventory responses omit sale price but keep import price', async () => {
  const db = {
    async all() {
      return [{
        id: 'item-1',
        branch_id: 'branch-1',
        sku: 'SP-001',
        name: 'Sản phẩm',
        quantity: 3,
        min_threshold: 1,
        unit: 'cái',
        price: 2500,
        category: 'Khác',
        last_import_price: 1500,
      }];
    },
    async get() {
      return { enabled: 1 };
    },
  };
  const staff = { ...employee, role: 'STAFF', staffRole: 'Nhân viên' };
  const result = await listInventory(db, staff, {});

  assert.equal('price' in result.data[0], false);
  // Giá nhập của từng lần nhập không phải dữ liệu mật: mọi tài khoản xem được.
  assert.equal(result.data[0].lastImportPrice, 1500);
});

test('Đổi giá bán tạo thông báo PRICE_UPDATE cho nhân viên các chi nhánh', async () => {
  const db = priceDb(true);
  const result = await setPrice(db, employee, 'SP-001', { price: 2500 });
  assert.equal(result.data.price, 2500);

  const insert = db.runs.find((call) => call.sql.includes('INSERT INTO notifications'));
  assert.ok(insert, 'phải có lệnh INSERT INTO notifications');
  assert.ok(insert.params.includes('PRICE_UPDATE'), 'thông báo phải có type PRICE_UPDATE');
  assert.ok(
    insert.params.some((value) => typeof value === 'string' && value.includes('1.000đ → 2.500đ')),
    'nội dung thông báo phải nêu giá cũ → giá mới'
  );
});
