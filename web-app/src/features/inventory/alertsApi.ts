import { requestV1 } from '../../services/apiClient';

export interface InventoryAlert {
  inventoryId: string;
  storeId: string;
  storeName: string | null;
  productId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  barcode: string | null;
  quantity: number;
  minQuantity: number;
  shortageQuantity: number;
  updatedAt: string;
}

export interface AlertQuery {
  storeId?: string;
  page?: number;
  size?: number;
}

export interface AlertResult {
  items: InventoryAlert[];
  page: number;
  size: number;
  total: number;
}

export const listInventoryAlerts = async (query: AlertQuery = {}): Promise<AlertResult> => {
  const search = new URLSearchParams();
  if (query.storeId) search.set('storeId', query.storeId);
  if (query.page) search.set('page', String(query.page));
  if (query.size) search.set('size', String(query.size));
  const text = search.toString();
  const res = await requestV1<InventoryAlert[]>(
    `/api/v1/inventories/alerts${text ? `?${text}` : ''}`
  );
  const items = res.data ?? [];
  return {
    items,
    page: res.meta?.page ?? query.page ?? 1,
    size: res.meta?.size ?? query.size ?? 50,
    total: res.meta?.total ?? items.length,
  };
};
