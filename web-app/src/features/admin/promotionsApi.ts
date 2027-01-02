import { requestV1 } from '../../services/apiClient';

export type DiscountType = 'FIXED' | 'PERCENT';
export type PromotionStatus = 'ACTIVE' | 'INACTIVE';

export interface Promotion {
  promotionId: string;
  code: string;
  name: string;
  description: string | null;
  discountType: DiscountType;
  discountValue: number;
  maxDiscountAmount: number | null;
  minOrderAmount: number;
  pointsCost: number;
  usageLimit: number | null;
  usedCount: number;
  startDate: string;
  endDate: string;
  status: PromotionStatus;
  createdAt: string;
  updatedAt: string;
}

export interface PromotionInput {
  code: string;
  name: string;
  description: string;
  discountType: DiscountType;
  discountValue: number;
  maxDiscountAmount: number | null;
  minOrderAmount: number;
  pointsCost: number;
  usageLimit: number | null;
  startDate: string;
  endDate: string;
  status: PromotionStatus;
}

export interface PromotionQuery {
  status?: PromotionStatus | '';
  page?: number;
  size?: number;
}

export interface LoyaltyConfig {
  pointsPerAmount: number;
  silverThreshold: number;
  goldThreshold: number;
  platinumThreshold: number;
  updatedAt?: string | null;
}

export const listPromotions = async (
  query: PromotionQuery = {}
): Promise<{ items: Promotion[]; page: number; size: number; total: number }> => {
  const search = new URLSearchParams();
  if (query.status) search.set('status', query.status);
  if (query.page) search.set('page', String(query.page));
  if (query.size) search.set('size', String(query.size));
  const qs = search.toString() ? `?${search.toString()}` : '';

  const res = await requestV1<Promotion[]>(`/api/v1/loyalty/promotions${qs}`);
  return {
    items: res.data ?? [],
    page: res.meta?.page ?? query.page ?? 1,
    size: res.meta?.size ?? query.size ?? 20,
    total: res.meta?.total ?? res.data?.length ?? 0,
  };
};

export const createPromotion = async (input: PromotionInput): Promise<Promotion> => {
  const res = await requestV1<Promotion>('/api/v1/loyalty/promotions', {
    method: 'POST',
    body: input,
  });
  return res.data;
};

export const updatePromotion = async (
  promotionId: string,
  input: PromotionInput
): Promise<Promotion> => {
  const res = await requestV1<Promotion>(
    `/api/v1/loyalty/promotions/${encodeURIComponent(promotionId)}`,
    {
      method: 'PUT',
      body: input,
    }
  );
  return res.data;
};

/** Xoá chương trình khuyến mãi = chuyển trạng thái INACTIVE. */
export const deactivatePromotion = async (promotionId: string): Promise<void> => {
  await requestV1(`/api/v1/loyalty/promotions/${encodeURIComponent(promotionId)}`, {
    method: 'DELETE',
  });
};

export const getLoyaltyConfig = async (): Promise<LoyaltyConfig> => {
  const res = await requestV1<LoyaltyConfig>('/api/v1/loyalty/config');
  return res.data;
};

export const updateLoyaltyConfig = async (
  input: Omit<LoyaltyConfig, 'updatedAt'>
): Promise<LoyaltyConfig> => {
  const res = await requestV1<LoyaltyConfig>('/api/v1/loyalty/config', {
    method: 'PUT',
    body: input,
  });
  return res.data;
};
