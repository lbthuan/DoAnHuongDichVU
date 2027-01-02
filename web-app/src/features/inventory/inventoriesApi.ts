import { requestV1 } from '../../services/apiClient';
import type { StoreInventoryItem } from '../pos/types';

export interface InventoriesQuery {
  storeId?: string;
  keyword?: string;
  lowStockOnly?: boolean;
  page?: number;
  size?: number;
}

export interface PagedInventoriesResult {
  items: StoreInventoryItem[];
  page: number;
  size: number;
  total: number;
}

export const listBranchInventories = async (
  query: InventoriesQuery = {}
): Promise<PagedInventoriesResult> => {
  const search = new URLSearchParams();
  if (query.storeId) search.set('storeId', query.storeId);
  if (query.keyword?.trim()) search.set('keyword', query.keyword.trim());
  if (query.lowStockOnly) search.set('lowStockOnly', 'true');
  search.set('page', String(query.page ?? 1));
  search.set('size', String(query.size ?? 20));

  const res = await requestV1<StoreInventoryItem[]>(`/api/v1/inventories?${search.toString()}`);
  return {
    items: res.data ?? [],
    page: res.meta?.page ?? query.page ?? 1,
    size: res.meta?.size ?? query.size ?? 20,
    total: res.meta?.total ?? res.data?.length ?? 0,
  };
};
