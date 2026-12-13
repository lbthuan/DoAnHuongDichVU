import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '../src/db/connection.mjs';

/** Tạo client với driver giả, ghi lại câu SQL và tham số đã gửi. */
const fakeClient = (rows = [{ id: 1 }]) => {
  const calls = [];
  const client = createClient(async () => ({
    input(name, value) {
      calls.push([name, value]);
      return this;
    },
    async query(sql) {
      calls.push(['SQL', sql]);
      return { recordset: rows, rowsAffected: [rows.length] };
    },
  }));
  return { client, calls };
};

test('db.all / get / run nhận tham số theo thứ tự và đổi ? thành @pN', async () => {
  const { client, calls } = fakeClient([{ id: 1 }, { id: 2 }]);

  assert.deepEqual(await client.all('SELECT * FROM t WHERE a = ? AND b = ?', 10, 'x'), [
    { id: 1 },
    { id: 2 },
  ]);
  assert.deepEqual(
    calls.filter(([name]) => name !== 'SQL'),
    [
      ['p0', 10],
      ['p1', 'x'],
    ]
  );
  assert.equal(calls.at(-1)[1], 'SELECT * FROM t WHERE a = @p0 AND b = @p1');
});

test('db.get trả về dòng đầu, null khi rỗng', async () => {
  assert.deepEqual(await fakeClient([{ id: 7 }]).client.get('SELECT 1'), { id: 7 });
  assert.equal(await fakeClient([]).client.get('SELECT 1'), null);
});

test('db.run trả số dòng bị ảnh hưởng', async () => {
  assert.deepEqual(await fakeClient([{ id: 1 }, { id: 2 }]).client.run('UPDATE t SET a = 1'), {
    changes: 2,
  });
});

test('tách hàm khỏi object vẫn chạy (không phụ thuộc this)', async () => {
  const { client } = fakeClient([{ id: 3 }]);
  const { all, get, run } = client;

  assert.deepEqual(await all('SELECT 1'), [{ id: 3 }]);
  assert.deepEqual(await get('SELECT 1'), { id: 3 });
  assert.deepEqual(await run('UPDATE 1'), { changes: 1 });
});

test('chuỗi ISO datetime được đổi sang Date trước khi truyền vào driver', async () => {
  const { client, calls } = fakeClient();
  await client.all('SELECT 1 WHERE created_at > ?', '2026-12-13T05:00:00.000Z');

  const value = calls.find(([name]) => name === 'p0')[1];
  assert.ok(value instanceof Date);
});
