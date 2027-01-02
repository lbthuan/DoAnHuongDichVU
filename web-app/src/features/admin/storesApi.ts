import { requestV1 } from '../../services/apiClient';

export interface Store {
  id: string;
  storeId: string;
  name: string;
  address: string;
  phone?: string | null;
  lat?: number | null;
  lng?: number | null;
  isMainBranch: boolean;
}

export interface StoreInput {
  name: string;
  address: string;
  phone?: string | null;
  lat?: number | null;
  lng?: number | null;
  isMainBranch: boolean;
}

export const listStores = async (): Promise<Store[]> => {
  const res = await requestV1<Store[]>('/api/v1/stores');
  return res.data ?? [];
};

export const createStore = async (input: StoreInput): Promise<Store> => {
  const res = await requestV1<Store>('/api/v1/stores', {
    method: 'POST',
    body: input,
  });
  return res.data;
};

export const updateStore = async (id: string, input: StoreInput): Promise<Store> => {
  const res = await requestV1<Store>(`/api/v1/stores/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: input,
  });
  return res.data;
};

export const deleteStore = async (id: string): Promise<void> => {
  await requestV1(`/api/v1/stores/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
};
