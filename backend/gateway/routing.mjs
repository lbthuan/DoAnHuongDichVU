/**
 * Bảng định tuyến của API Gateway.
 *
 * Chỉ còn đường dẫn chuẩn /api/v1/... và SOAP /soap/...; lớp routing cũ đã bị gỡ.
 * Đường dẫn /api/v1/... hoặc /soap/... chưa mở trả 501, đường dẫn còn lại trả
 * null để gateway trả 404 NOT_FOUND.
 */
export const V1_ROUTES = [
  { prefix: '/api/v1/auth', service: 'identity' },
  { prefix: '/api/v1/products', service: 'catalog' },
  { prefix: '/api/v1/categories', service: 'catalog' },
  { prefix: '/api/v1/inventories', service: 'inventory' },
  { prefix: '/api/v1/orders', service: 'order' },
  { prefix: '/api/v1/loyalty', service: 'loyalty' },
  { prefix: '/api/v1/stores', service: 'identity' },
  { prefix: '/api/v1/staff', service: 'identity' },
  { prefix: '/api/v1/users', service: 'identity' },
  { prefix: '/api/v1/notifications', service: 'identity' },
  { prefix: '/api/v1/reports', service: 'report' },
];

/** Đường SOAP hoá đơn điện tử & API đối soát log. */
export const SOAP_ROUTES = [
  { prefix: '/soap/invoice', service: 'integration' },
  { prefix: '/api/v1/integrations', service: 'integration' },
];

const matchesPrefix = (pathname, prefix) =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

export const resolveTarget = (pathname) => {
  for (const route of V1_ROUTES) {
    if (matchesPrefix(pathname, route.prefix)) {
      return { service: route.service, path: pathname };
    }
  }
  for (const route of SOAP_ROUTES) {
    if (matchesPrefix(pathname, route.prefix)) {
      return { service: route.service, path: pathname };
    }
  }
  if (matchesPrefix(pathname, '/api/v1') || matchesPrefix(pathname, '/soap')) {
    return { notImplemented: true };
  }
  return null;
};
