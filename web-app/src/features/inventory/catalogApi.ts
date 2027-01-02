import { requestV1 } from '../../services/apiClient';

export type ProductStatus = 'ACTIVE' | 'INACTIVE';

export interface Product {
  productId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  sellingPrice: number;
  price: number;
  costPrice: number | null;
  barcode: string | null;
  status: ProductStatus;
  minThreshold: number;
  imageFile: string | null;
  imageUrl?: string | null;
}

export interface ProductInput {
  sku: string;
  name: string;
  category: string;
  unit: string;
  price: number;
  costPrice?: number | null;
  barcode?: string;
  minThreshold: number;
  capacityWeight?: string;
  appearanceDescription?: string;
  imageUrl?: string;
  imageBase64?: string;
  imageMimeType?: string;
}

export interface ProductUpdateInput {
  name: string;
  category: string;
  unit: string;
  price?: number;
  costPrice?: number | null;
  barcode?: string;
  minThreshold: number;
  capacityWeight?: string;
  appearanceDescription?: string;
  imageUrl?: string;
  imageBase64?: string;
  imageMimeType?: string;
}

export interface Category {
  id: string;
  categoryId: string;
  name: string;
  description?: string | null;
  productCount: number;
}

export interface PagedResult<T> {
  items: T[];
  page: number;
  size: number;
  total: number;
}

export interface ProductQuery {
  keyword?: string;
  category?: string;
  status?: ProductStatus | '';
  page?: number;
  size?: number;
}

const toQuery = (params: Record<string, string | number | undefined | null>): string => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : '';
};

export const listProducts = async (query: ProductQuery = {}): Promise<PagedResult<Product>> => {
  const qs = toQuery({
    keyword: query.keyword?.trim(),
    category: query.category?.trim(),
    status: query.status,
    page: query.page,
    size: query.size,
  });
  const res = await requestV1<Product[]>(`/api/v1/products${qs}`);
  return {
    items: res.data ?? [],
    page: res.meta?.page ?? query.page ?? 1,
    size: res.meta?.size ?? query.size ?? 20,
    total: res.meta?.total ?? res.data?.length ?? 0,
  };
};

export const createProduct = async (input: ProductInput): Promise<Product> => {
  const res = await requestV1<Product>('/api/v1/products', {
    method: 'POST',
    body: input,
  });
  return res.data;
};

export const updateProduct = async (sku: string, input: ProductUpdateInput): Promise<Product> => {
  const res = await requestV1<Product>(`/api/v1/products/${encodeURIComponent(sku)}`, {
    method: 'PATCH',
    body: input,
  });
  return res.data;
};

export const updateProductStatus = async (
  sku: string,
  status: ProductStatus
): Promise<Product> => {
  const res = await requestV1<Product>(`/api/v1/products/${encodeURIComponent(sku)}/status`, {
    method: 'PATCH',
    body: { status },
  });
  return res.data;
};

export const deleteProduct = async (sku: string): Promise<void> => {
  await requestV1(`/api/v1/products/${encodeURIComponent(sku)}`, {
    method: 'DELETE',
  });
};

export const getProductImage = async (sku: string): Promise<string | null> => {
  const res = await requestV1<{ mimeType?: string; base64?: string; imageUrl?: string } | string | null>(
    `/api/v1/products/${encodeURIComponent(sku)}/image`
  );
  const data = res.data;
  if (!data) return null;
  if (typeof data === 'string') return data;
  if (data.imageUrl) return data.imageUrl;
  if (data.mimeType && data.base64) {
    return `data:${data.mimeType};base64,${data.base64}`;
  }
  return null;
};

export const updateProductPrice = async (sku: string, price: number): Promise<void> => {
  await requestV1(`/api/v1/products/${encodeURIComponent(sku)}/price`, {
    method: 'PATCH',
    body: { price },
  });
};

export const listCategories = async (
  keyword = ''
): Promise<{ items: Category[]; total: number }> => {
  const qs = toQuery({ keyword: keyword.trim() });
  const res = await requestV1<Category[]>(`/api/v1/categories${qs}`);
  return { items: res.data ?? [], total: res.meta?.total ?? res.data?.length ?? 0 };
};

export const createCategory = async (name: string, description?: string): Promise<Category> => {
  const res = await requestV1<Category>('/api/v1/categories', {
    method: 'POST',
    body: { name, ...(description?.trim() ? { description: description.trim() } : {}) },
  });
  return res.data;
};

export const updateCategory = async (
  id: string,
  name: string,
  description?: string
): Promise<Category> => {
  const res = await requestV1<Category>(`/api/v1/categories/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: { name, description: description?.trim() ?? '' },
  });
  return res.data;
};

export const deleteCategory = async (id: string): Promise<void> => {
  await requestV1(`/api/v1/categories/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
};
