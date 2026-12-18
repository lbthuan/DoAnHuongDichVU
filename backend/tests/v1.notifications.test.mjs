import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import { createRouter } from '../src/http/router.mjs';
import { registerNotificationsV1Routes } from '../src/v1/notifications.v1.routes.mjs';
import { AppError } from '../src/utils/errors.mjs';

const bodyReq = (payload) => Readable.from([Buffer.from(JSON.stringify(payload), 'utf8')]);

const createNotifyDb = (userId = 'u1') => {
  const rows = [
    {
      id: 'n1',
      recipient_user_id: userId,
      type: 'ORDER',
      title: 'Đơn mới',
      message: 'Có đơn mới',
      target_path: null,
      entity_type: null,
      entity_id: null,
      is_read: 0,
      read_at: null,
      created_at: '2026-12-18T01:00:00Z',
    },
    {
      id: 'n2',
      recipient_user_id: userId,
      type: 'ORDER',
      title: 'Đơn mới 2',
      message: 'Có đơn mới 2',
      target_path: null,
      entity_type: null,
      entity_id: null,
      is_read: 0,
      read_at: null,
      created_at: '2026-12-18T02:00:00Z',
    },
    {
      id: 'n3',
      recipient_user_id: 'u2',
      type: 'ORDER',
      title: 'Của người khác',
      message: 'Không được thấy',
      target_path: null,
      entity_type: null,
      entity_id: null,
      is_read: 0,
      read_at: null,
      created_at: '2026-12-18T03:00:00Z',
    },
  ];

  return {
    rows,
    async all(sql, ...params) {
      if (sql.includes('FROM dbo.notifications') && sql.includes('SELECT TOP (?)')) {
        const [limit, uid] = params;
        return rows
          .filter((row) => row.recipient_user_id === uid)
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, limit);
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
    async get(sql, ...params) {
      if (sql.includes('COUNT(*) AS total FROM dbo.notifications')) {
        return {
          total: rows.filter((row) => row.recipient_user_id === params[0] && !row.is_read).length,
        };
      }
      if (sql.startsWith('SELECT id FROM dbo.notifications WHERE id = ?')) {
        const found = rows.find(
          (row) => row.id === params[0] && row.recipient_user_id === params[1]
        );
        return found ? { id: found.id } : null;
      }
      return null;
    },
    async run(sql, ...params) {
      if (sql.includes('UPDATE dbo.notifications') && sql.includes('WHERE id = ?')) {
        const [id, uid] = params;
        const row = rows.find((r) => r.id === id && r.recipient_user_id === uid);
        if (row) row.is_read = 1;
        return { changes: row ? 1 : 0 };
      }
      if (sql.includes('UPDATE dbo.notifications SET is_read = 1') && sql.includes('AND is_read = 0')) {
        const uid = params[0];
        let changes = 0;
        for (const row of rows) {
          if (row.recipient_user_id === uid && !row.is_read) {
            row.is_read = 1;
            changes += 1;
          }
        }
        return { changes };
      }
      if (sql.startsWith('DELETE FROM dbo.notifications')) {
        const [uid, ...ids] = params;
        const before = rows.length;
        for (let index = rows.length - 1; index >= 0; index -= 1) {
          if (rows[index].recipient_user_id === uid && ids.includes(rows[index].id)) {
            rows.splice(index, 1);
          }
        }
        return { changes: before - rows.length };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
};

const setup = () => {
  const router = createRouter();
  registerNotificationsV1Routes(router);
  return router;
};

test('Thông báo v1: đăng ký đủ 4 route, chỉ cần đăng nhập', () => {
  const router = setup();
  const list = router.list();

  assert.ok(list.includes('GET /api/v1/notifications'));
  assert.ok(list.includes('PATCH /api/v1/notifications/:id/read'));
  assert.ok(list.includes('PATCH /api/v1/notifications/read-all'));
  assert.ok(list.includes('DELETE /api/v1/notifications'));

  for (const [method, path] of [
    ['GET', '/api/v1/notifications'],
    ['PATCH', '/api/v1/notifications/n1/read'],
    ['PATCH', '/api/v1/notifications/read-all'],
    ['DELETE', '/api/v1/notifications'],
  ]) {
    const matched = router.match(method, path);
    assert.ok(matched.route, `Thiếu route ${method} ${path}`);
    assert.equal(matched.route.permission, null);
    assert.equal(matched.route.public, false);
  }
});

test('Thông báo v1: GET trả danh sách và số chưa đọc của đúng tài khoản', async () => {
  const router = setup();
  const db = createNotifyDb('u1');
  const handler = router.match('GET', '/api/v1/notifications').route.handler;

  const result = await handler({ db, auth: { id: 'u1' }, query: { limit: '50' } });
  assert.equal(result.data.items.length, 2);
  assert.deepEqual(
    result.data.items.map((item) => item.id),
    ['n2', 'n1']
  );
  assert.equal(result.data.unreadCount, 2);
  assert.ok(!result.data.items.some((item) => item.id === 'n3'));
});

test('Thông báo v1: PATCH read và read-all cập nhật đúng tài khoản, thông báo người khác 404', async () => {
  const router = setup();
  const db = createNotifyDb('u1');
  const readHandler = router.match('PATCH', '/api/v1/notifications/n1/read').route.handler;
  const readAllHandler = router.match('PATCH', '/api/v1/notifications/read-all').route.handler;
  const listHandler = router.match('GET', '/api/v1/notifications').route.handler;

  const read = await readHandler({ db, auth: { id: 'u1' }, params: { id: 'n1' } });
  assert.deepEqual(read.data, { id: 'n1', isRead: true });

  const afterRead = await listHandler({ db, auth: { id: 'u1' }, query: {} });
  assert.equal(afterRead.data.unreadCount, 1);

  await assert.rejects(
    readHandler({ db, auth: { id: 'u1' }, params: { id: 'n3' } }),
    (error) => error instanceof AppError && error.status === 404
  );

  const all = await readAllHandler({ db, auth: { id: 'u1' } });
  assert.equal(all.data.updated, 1);

  const afterAll = await listHandler({ db, auth: { id: 'u1' }, query: {} });
  assert.equal(afterAll.data.unreadCount, 0);
  assert.equal(db.rows.find((row) => row.id === 'n3').is_read, 0);
});

test('Thông báo v1: DELETE xoá đúng id được chọn, chặn danh sách rỗng', async () => {
  const router = setup();
  const db = createNotifyDb('u1');
  const deleteHandler = router.match('DELETE', '/api/v1/notifications').route.handler;
  const listHandler = router.match('GET', '/api/v1/notifications').route.handler;

  const removed = await deleteHandler({
    db,
    auth: { id: 'u1' },
    req: bodyReq({ ids: ['n1', 'n3'] }),
  });
  assert.equal(removed.data.removed, 1);
  assert.deepEqual(
    db.rows.map((row) => row.id).sort(),
    ['n2', 'n3']
  );

  await assert.rejects(
    deleteHandler({ db, auth: { id: 'u1' }, req: bodyReq({ ids: [] }) }),
    (error) => error instanceof AppError && error.status === 400
  );

  const list = await listHandler({ db, auth: { id: 'u1' }, query: {} });
  assert.deepEqual(
    list.data.items.map((item) => item.id),
    ['n2']
  );
});
