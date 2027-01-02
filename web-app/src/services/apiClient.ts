const API_BASE_URL = (
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_URL ||
  'http://localhost:5000'
).replace(/\/+$/, '');

const TOKEN_STORAGE_KEY = 'soa_pos_access_token';
const REFRESH_STORAGE_KEY = 'soa_pos_refresh_token';
const USER_STORAGE_KEY = 'soa_pos_user';

export class ApiClientError extends Error {
  status: number;
  code: string;
  fields?: Record<string, string>;

  constructor(status: number, code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const tokenStorage = {
  getAccessToken: () => localStorage.getItem(TOKEN_STORAGE_KEY),
  getRefreshToken: () => localStorage.getItem(REFRESH_STORAGE_KEY),
  getUserRaw: () => localStorage.getItem(USER_STORAGE_KEY),
  saveSession: (accessToken: string, refreshToken: string | null, user: unknown) => {
    localStorage.setItem(TOKEN_STORAGE_KEY, accessToken);
    if (refreshToken) localStorage.setItem(REFRESH_STORAGE_KEY, refreshToken);
    if (user !== undefined) {
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
    }
  },
  updateTokens: (accessToken: string, refreshToken?: string | null) => {
    localStorage.setItem(TOKEN_STORAGE_KEY, accessToken);
    if (refreshToken) localStorage.setItem(REFRESH_STORAGE_KEY, refreshToken);
  },
  clear: () => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(REFRESH_STORAGE_KEY);
    localStorage.removeItem(USER_STORAGE_KEY);
  },
};

export const generateIdempotencyKey = (prefix = 'pos'): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
};

export interface V1Envelope<T> {
  data: T;
  meta?: { page: number; size: number; total: number };
  stale?: boolean;
  message?: string;
  error: { code: string; message: string; fields?: Record<string, string> } | null;
}

/**
 * Chống race condition khi nhiều request song song cùng nhận HTTP 401:
 * tất cả dùng chung 1 lượt POST /api/v1/auth/refresh duy nhất.
 */
let refreshInFlight: Promise<string | null> | null = null;

async function refreshAccessTokenOnce(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;

  const refreshToken = tokenStorage.getRefreshToken();
  if (!refreshToken) return null;

  refreshInFlight = (async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Client-Platform': 'web',
        },
        body: JSON.stringify({ refreshToken }),
      });

      if (!response.ok) return null;

      const json = (await response.json().catch(() => null)) as V1Envelope<{
        accessToken?: string;
        refreshToken?: string;
      }> | null;

      const nextAccess = json?.data?.accessToken;
      if (!nextAccess) return null;

      tokenStorage.updateTokens(nextAccess, json?.data?.refreshToken ?? null);
      return nextAccess;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export async function requestV1<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    idempotencyKey?: string;
    skipAuthRedirect?: boolean;
    _retriedAfterRefresh?: boolean;
  } = {}
): Promise<V1Envelope<T>> {
  const method = options.method ?? 'GET';
  const token = tokenStorage.getAccessToken();

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Client-Platform': 'web',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      `Không kết nối được API Gateway (${API_BASE_URL}). Hãy kiểm tra backend đã chạy cổng 5000 chưa.`
    );
  }

  // Tự động gọi POST /api/v1/auth/refresh 1 lần khi gặp 401 rồi retry request gốc.
  const isRefreshEndpoint = path.startsWith('/api/v1/auth/refresh');
  if (
    response.status === 401 &&
    !options.skipAuthRedirect &&
    !options._retriedAfterRefresh &&
    !isRefreshEndpoint
  ) {
    const nextToken = await refreshAccessTokenOnce();
    if (nextToken) {
      return requestV1<T>(path, {
        ...options,
        _retriedAfterRefresh: true,
      });
    }
    tokenStorage.clear();
    window.dispatchEvent(new Event('pos:unauthorized'));
  } else if (response.status === 401 && !options.skipAuthRedirect) {
    tokenStorage.clear();
    window.dispatchEvent(new Event('pos:unauthorized'));
  }

  let json: V1Envelope<T> | null = null;
  try {
    json = (await response.json()) as V1Envelope<T>;
  } catch {
    json = null;
  }

  if (!response.ok || json?.error) {
    const code = json?.error?.code || `HTTP_${response.status}`;
    const msg = json?.error?.message || `Yêu cầu thất bại (HTTP ${response.status})`;
    throw new ApiClientError(response.status, code, msg, json?.error?.fields);
  }

  return json ?? { data: null as unknown as T, error: null };
}
