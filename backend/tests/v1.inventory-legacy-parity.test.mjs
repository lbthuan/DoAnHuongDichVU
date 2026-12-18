import assert from 'node:assert/strict';
import test from 'node:test';
import { createRouter } from '../src/http/router.mjs';
import { registerInventoryV1Routes } from '../src/v1/inventory.v1.routes.mjs';

const setup = () => {
  const router = createRouter();
  registerInventoryV1Routes(router);
  return router;
};

test('Kho v1: route chuyển kho bổ sung — báo thiếu, huỷ phiếu (quyền inventory)', () => {
  const router = setup();

  for (const [method, path] of [
    ['POST', '/api/v1/inventories/transfers/t1/report-shortage'],
    ['POST', '/api/v1/inventories/transfers/t1/cancel'],
  ]) {
    const matched = router.match(method, path);
    assert.ok(matched.route, `Thiếu route ${method} ${path}`);
    assert.equal(matched.route.permission, 'inventory');
    assert.equal(matched.params.id, 't1');
  }
});

test('Kho v1: route lô hết hạn và huỷ hàng hết hạn (quyền inventory)', () => {
  const router = setup();

  for (const [method, path] of [
    ['GET', '/api/v1/inventories/expiry-lots'],
    ['GET', '/api/v1/inventories/expired-disposals'],
    ['POST', '/api/v1/inventories/expired-disposals'],
    ['GET', '/api/v1/inventories/expired-disposals/d1/evidence'],
    ['GET', '/api/v1/inventories/expired-disposal-drafts'],
    ['PUT', '/api/v1/inventories/expired-disposal-drafts/dr1'],
    ['DELETE', '/api/v1/inventories/expired-disposal-drafts/dr1'],
  ]) {
    const matched = router.match(method, path);
    assert.ok(matched.route, `Thiếu route ${method} ${path}`);
    assert.equal(matched.route.permission, 'inventory');
  }
});

test('Kho v1: route nháp phiếu nhập (quyền import)', () => {
  const router = setup();

  for (const [method, path] of [
    ['GET', '/api/v1/inventories/purchase-drafts'],
    ['PUT', '/api/v1/inventories/purchase-drafts/dr1'],
    ['DELETE', '/api/v1/inventories/purchase-drafts/dr1'],
  ]) {
    const matched = router.match(method, path);
    assert.ok(matched.route, `Thiếu route ${method} ${path}`);
    assert.equal(matched.route.permission, 'import');
  }
});

test('Kho v1: route nháp phiếu nhập không đè lên route phiếu nhập hiện có', () => {
  const router = setup();

  assert.equal(router.match('GET', '/api/v1/inventories/imports').route.permission, 'import');
  assert.equal(
    router.match('POST', '/api/v1/inventories/imports/imp1/confirm').route.permission,
    'import'
  );
  assert.equal(
    router.match('POST', '/api/v1/inventories/transfers/t1/receive').route.permission,
    'inventory'
  );
});
