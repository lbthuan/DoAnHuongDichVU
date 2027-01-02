import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError } from '../src/utils/errors.mjs';
import {
  createStore,
  deleteStore,
  listStores,
  updateStore,
} from '../src/v1/stores.v1.routes.mjs';

const ADMIN = { role: 'ADMIN', staffId: null };
const MANAGER_B1 = {
  role: 'MANAGER',
  staffRole: 'Quản lý',
  staffId: 'nv1',
  branchId: 'b1',
  branchIds: ['b1'],
};

const createMemoryDb = (relatedByTable = {}) => {
  let rows = [
    { id: 'b1', name: 'Chi nhánh Quận 1', address: '123 Nguyễn Huệ', is_main_branch: 1 },
    { id: 'b2', name: 'Chi nhánh Quận 3', address: '45 Võ Văn Tần', is_main_branch: 0 },
  ];

  const tableOf = (sql) => {
    const match = sql.match(/FROM\s+([a-z_]+)/i);
    return match ? match[1].toLowerCase() : '';
  };

  return {
    rows,
    async all(sql, ...params) {
      if (sql.includes('WHERE id IN')) {
        return rows
          .filter((row) => params.includes(row.id))
          .sort(
            (a, b) =>
              Number(b.is_main_branch) - Number(a.is_main_branch) ||
              a.name.localeCompare(b.name)
          );
      }
      return [...rows].sort(
        (a, b) =>
          Number(b.is_main_branch) - Number(a.is_main_branch) ||
          a.name.localeCompare(b.name)
      );
    },
    async get(sql, ...params) {
      if (sql.startsWith('SELECT * FROM branches WHERE id =')) {
        return rows.find((row) => row.id === params[0]) ?? null;
      }
      if (sql.includes('LOWER(name) = LOWER(?)')) {
        const found = rows.find(
          (row) => row.name.toLowerCase() === String(params[0]).toLowerCase()
        );
        return found ? { id: found.id } : null;
      }
      if (sql.includes('COUNT(*) AS total')) {
        if (sql.includes('FROM branches')) {
          // Admin xem mọi chi nhánh; Manager xem chi nhánh được phân công.
          const isAdmin = !sql.includes('WHERE id IN');
          if (isAdmin) return { total: rows.length };
          return { total: rows.filter((row) => params.includes(row.id)).length };
        }
        return { total: relatedByTable[tableOf(sql)] ?? 0 };
      }
      return null;
    },
    async run(sql, ...params) {
      if (sql.startsWith('UPDATE branches SET is_main_branch = 0')) {
        const exceptId = sql.includes('WHERE id <> ?') ? params[0] : null;
        for (const row of rows) {
          if (row.id !== exceptId) row.is_main_branch = 0;
        }
        return { changes: rows.length };
      }
      if (sql.startsWith('INSERT INTO branches')) {
        const [id, name, address, phone, lat, lng, isMain] = params;
        rows.push({ id, name, address, phone, lat, lng, is_main_branch: isMain });
        return { changes: 1 };
      }
      if (sql.startsWith('UPDATE branches SET name = ?')) {
        const [name, address, phone, lat, lng, isMain, id] = params;
        const row = rows.find((item) => item.id === id);
        if (row) Object.assign(row, { name, address, phone, lat, lng, is_main_branch: isMain });
        return { changes: row ? 1 : 0 };
      }
      if (sql.startsWith('DELETE FROM branches')) {
        const before = rows.length;
        const kept = rows.filter((row) => row.id !== params[0]);
        rows.splice(0, rows.length, ...kept);
        return { changes: before - rows.length };
      }
      return { changes: 0 };
    },
  };
};

test('M4: Admin xem mọi chi nhánh, Manager chỉ thấy chi nhánh được phân công', async () => {
  const admin = await listStores(createMemoryDb(), ADMIN);
  assert.equal(admin.meta.total, 2);
  assert.equal(admin.data[0].id, 'b1');
  assert.equal(admin.data[0].isMainBranch, true);

  const manager = await listStores(createMemoryDb(), MANAGER_B1);
  assert.deepEqual(manager.data.map((row) => row.id), ['b1']);
});

test('M4: Admin tạo chi nhánh, trùng tên bị chặn 409, Manager bị 403', async () => {
  const db = createMemoryDb();
  const created = await createStore(db, ADMIN, {
    name: '  Chi nhánh Tân Bình  ',
    address: ' 10 Cộng Hoà ',
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.name, 'Chi nhánh Tân Bình');
  assert.equal(created.data.address, '10 Cộng Hoà');
  assert.equal(created.data.isMainBranch, false);
  assert.equal(db.rows.length, 3);

  await assert.rejects(
    () => createStore(db, ADMIN, { name: 'chi nhánh quận 1', address: 'x' }),
    (err) => err instanceof AppError && err.status === 409 && err.code === 'STORE_NAME_EXISTS'
  );
  await assert.rejects(
    () => createStore(db, MANAGER_B1, { name: 'Chi nhánh Mới', address: 'x' }),
    (err) => err instanceof AppError && err.status === 403
  );
  await assert.rejects(
    () => createStore(db, ADMIN, { name: '', address: '' }),
    (err) =>
      err instanceof AppError &&
      err.status === 400 &&
      !!err.fields?.name &&
      !!err.fields?.address
  );
});

test('M4: tạo chi nhánh chính thì chi nhánh chính cũ mất đánh dấu', async () => {
  const db = createMemoryDb();
  const created = await createStore(db, ADMIN, {
    name: 'Chi nhánh Bình Thạnh',
    address: '1 Xô Viết Nghệ Tĩnh',
    isMainBranch: true,
  });
  assert.equal(created.data.isMainBranch, true);
  assert.equal(db.rows.find((row) => row.id === 'b1').is_main_branch, 0);
  assert.equal(db.rows.filter((row) => row.is_main_branch === 1).length, 1);
});

test('M4: Admin sửa chi nhánh, chặn trùng tên và bỏ đánh dấu chi nhánh chính', async () => {
  const db = createMemoryDb();
  const updated = await updateStore(db, ADMIN, 'b2', {
    name: 'Chi nhánh Quận 3 (mới)',
    address: '45 Võ Văn Tần',
  });
  assert.equal(updated.data.name, 'Chi nhánh Quận 3 (mới)');

  const promoted = await updateStore(db, ADMIN, 'b2', {
    name: 'Chi nhánh Quận 3 (mới)',
    address: '45 Võ Văn Tần',
    isMainBranch: true,
  });
  assert.equal(promoted.data.isMainBranch, true);
  assert.equal(db.rows.find((row) => row.id === 'b1').is_main_branch, 0);

  await assert.rejects(
    () =>
      updateStore(db, ADMIN, 'b2', {
        name: 'Chi nhánh Quận 1',
        address: 'x',
      }),
    (err) => err instanceof AppError && err.status === 409
  );
  await assert.rejects(
    () =>
      updateStore(db, ADMIN, 'b2', {
        name: 'Chi nhánh Quận 3 (mới)',
        address: 'x',
        isMainBranch: false,
      }),
    (err) => err instanceof AppError && err.status === 409 && err.code === 'MAIN_BRANCH_PROTECTED'
  );
  await assert.rejects(
    () => updateStore(db, ADMIN, 'b404', { name: 'X', address: 'Y' }),
    (err) => err instanceof AppError && err.status === 404
  );
  await assert.rejects(
    () => updateStore(db, MANAGER_B1, 'b2', { name: 'X', address: 'Y' }),
    (err) => err instanceof AppError && err.status === 403
  );
});

test('M4: xoá chi nhánh — chặn chi nhánh chính, chặn còn dữ liệu, Manager bị 403, còn lại xoá được', async () => {
  const db = createMemoryDb();
  await assert.rejects(
    () => deleteStore(db, ADMIN, 'b1'),
    (err) => err instanceof AppError && err.status === 409 && err.code === 'MAIN_BRANCH_PROTECTED'
  );

  const dbWithData = createMemoryDb({ orders: 2 });
  await assert.rejects(
    () => deleteStore(dbWithData, ADMIN, 'b2'),
    (err) => err instanceof AppError && err.status === 409 && err.code === 'STORE_HAS_DATA'
  );
  assert.equal(dbWithData.rows.length, 2);

  await assert.rejects(
    () => deleteStore(db, MANAGER_B1, 'b2'),
    (err) => err instanceof AppError && err.status === 403
  );

  const result = await deleteStore(db, ADMIN, 'b2');
  assert.deepEqual(result.data, { id: 'b2', deleted: true });
  assert.equal(db.rows.length, 1);
});
