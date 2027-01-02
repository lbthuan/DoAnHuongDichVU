/**
 * Helper giao tiếp HTTP nội bộ giữa các microservice khi chạy mô hình 6 DB độc lập (NFR-06).
 *
 * Nguyên tắc tương thích:
 * - Trong unit test (mock `db` không gắn `databaseName`) hoặc chế độ 1 DB cũ (`StoreApp`):
 *   `isSeparatedSoaDb(db, ownerDbName)` trả về `false` → dùng trực tiếp `db` cục bộ.
 * - Khi `db === null` (Report Service stateless) hoặc `db.databaseName` là tên 1 trong 6 DB riêng
 *   và khác `ownerDbName`: gọi HTTP nội bộ qua `callInternalService`.
 */
import { config } from '../config.mjs';
import { callInternalService } from './httpClient.mjs';

const OWNER_ALIAS_MAP = {
  identity: { envKey: 'IDENTITY_DB_NAME', service: 'identity' },
  storeidentitydb: { envKey: 'IDENTITY_DB_NAME', service: 'identity' },
  catalog: { envKey: 'CATALOG_DB_NAME', service: 'catalog' },
  storecatalogdb: { envKey: 'CATALOG_DB_NAME', service: 'catalog' },
  inventory: { envKey: 'INVENTORY_DB_NAME', service: 'inventory' },
  storeinventorydb: { envKey: 'INVENTORY_DB_NAME', service: 'inventory' },
  order: { envKey: 'ORDER_DB_NAME', service: 'order' },
  storeorderdb: { envKey: 'ORDER_DB_NAME', service: 'order' },
  loyalty: { envKey: 'LOYALTY_DB_NAME', service: 'loyalty' },
  storeloyaltydb: { envKey: 'LOYALTY_DB_NAME', service: 'loyalty' },
  integration: { envKey: 'INTEGRATION_DB_NAME', service: 'integration' },
  storeintegrationdb: { envKey: 'INTEGRATION_DB_NAME', service: 'integration' },
};

export const resolveOwnerDbName = (owner = '') => {
  const raw = typeof owner === 'string' ? owner.trim() : '';
  if (!raw) return '';
  const mapped = OWNER_ALIAS_MAP[raw.toLowerCase()];
  if (!mapped) return raw;
  const fromEnv = process.env[mapped.envKey];
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') {
    return fromEnv.trim();
  }
  return config.serviceDatabases?.[mapped.service] || raw;
};

export const isDedicatedOwnerDb = (db, owner = '') => {
  if (!db) return false;
  const dbName = typeof db.databaseName === 'string' ? db.databaseName.trim() : '';
  if (!dbName || dbName === 'StoreApp') return false;
  const ownerDbName = resolveOwnerDbName(owner);
  if (!ownerDbName) return false;
  return dbName === ownerDbName;
};

export const isSeparatedSoaDb = (db, owner = '') => {
  if (!db) return true;
  const dbName = typeof db.databaseName === 'string' ? db.databaseName.trim() : '';
  if (!dbName || dbName === 'StoreApp') return false;
  const ownerDbName = resolveOwnerDbName(owner);
  if (!ownerDbName) return true;
  return dbName !== ownerDbName;
};

const asArray = (data) =>
  Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];

const normalizeStore = (store) => ({
  id: store.storeId ?? store.id,
  storeId: store.storeId ?? store.id,
  name: store.name ?? '',
  address: store.address ?? '',
  phone: store.phone ?? null,
  lat: store.lat ?? null,
  lng: store.lng ?? null,
  isMainBranch: !!(store.isMainBranch ?? store.is_main_branch),
});

const normalizeProduct = (p) => {
  const sku = p.sku ?? p.productId;
  const price = Number(p.price ?? p.sellingPrice ?? 0);
  return {
    sku,
    productId: sku,
    name: p.name ?? '',
    category: p.category ?? '',
    categoryId: p.categoryId ?? p.category_id ?? null,
    unit: p.unit ?? '',
    price,
    sellingPrice: price,
    costPrice: p.costPrice ?? p.cost_price ?? null,
    barcode: p.barcode ?? null,
    capacityWeight: p.capacityWeight ?? p.capacity_weight ?? null,
    appearanceDescription: p.appearanceDescription ?? p.appearance_description ?? null,
    minThreshold: Number(p.minThreshold ?? p.min_threshold ?? 10),
    imageFile: p.imageFile ?? p.image_file ?? null,
    status: p.status ?? 'ACTIVE',
  };
};

export const fetchInternalStoresList = async (traceId = '') => {
  const data = await callInternalService({
    service: 'identity',
    method: 'GET',
    path: '/internal/stores',
    caller: 'soa-lookup',
    traceId,
  });
  return asArray(data).map(normalizeStore);
};

export const fetchInternalStoresMap = async (traceId = '') => {
  const list = await fetchInternalStoresList(traceId);
  return new Map(list.map((s) => [s.id, s]));
};

export const fetchInternalProductsList = async (traceId = '') => {
  const data = await callInternalService({
    service: 'catalog',
    method: 'GET',
    path: '/internal/products',
    caller: 'soa-lookup',
    traceId,
  });
  return asArray(data).map(normalizeProduct);
};

export const fetchInternalProductsMap = async (traceId = '') => {
  const list = await fetchInternalProductsList(traceId);
  return new Map(list.map((p) => [p.sku, p]));
};

export const findProductInMap = (productsMap, sku) => {
  if (!sku) return null;
  if (productsMap.has(sku)) return productsMap.get(sku);
  const lower = String(sku).toLowerCase();
  for (const product of productsMap.values()) {
    if (String(product.sku).toLowerCase() === lower) return product;
  }
  return null;
};

