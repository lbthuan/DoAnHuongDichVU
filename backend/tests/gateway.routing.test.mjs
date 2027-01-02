import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveTarget } from '../gateway/routing.mjs';
import { ENDPOINTS } from '../src/routes/index.mjs';

test('gateway: chỉ định tuyến route v1 và SOAP', () => {
  assert.deepEqual(resolveTarget('/api/v1/orders'), {
    service: 'order',
    path: '/api/v1/orders',
  });
  assert.deepEqual(resolveTarget('/api/v1/inventories/i1'), {
    service: 'inventory',
    path: '/api/v1/inventories/i1',
  });
  assert.deepEqual(resolveTarget('/api/v1/users'), {
    service: 'identity',
    path: '/api/v1/users',
  });
  assert.deepEqual(resolveTarget('/soap/invoice'), {
    service: 'integration',
    path: '/soap/invoice',
  });
});

test('gateway: đường dẫn legacy trả null (404) và route v1/SOAP chưa mở trả 501', () => {
  assert.equal(resolveTarget('/api/orders'), null);
  assert.equal(resolveTarget('/api/auth/login'), null);
  assert.equal(resolveTarget('/api/products/SP1'), null);
  assert.deepEqual(resolveTarget('/api/v1/unknown'), { notImplemented: true });
  assert.deepEqual(resolveTarget('/soap/unknown'), { notImplemented: true });
});

test('ENDPOINTS chỉ liệt kê endpoint v1/SOAP đang đăng ký, không có đường dẫn legacy', () => {
  assert.ok(ENDPOINTS.length > 100);
  assert.ok(ENDPOINTS.includes('GET    /api/v1/orders'));
  assert.ok(ENDPOINTS.includes('POST   /api/v1/inventories/imports'));
  assert.ok(ENDPOINTS.includes('GET    /api/v1/reports/dashboard'));
  assert.ok(ENDPOINTS.includes('GET    /api/v1/notifications'));
  assert.ok(ENDPOINTS.includes('GET    /soap/invoice'));
  assert.ok(ENDPOINTS.every((entry) => / (\/api\/v1\/|\/soap\/)/.test(entry)));
  assert.ok(ENDPOINTS.every((entry) => !/ \/api\/(?!v1\/)/.test(entry)));
});
