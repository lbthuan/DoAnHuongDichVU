import { API_TIMEOUT_MS } from './config';

export interface ApiEnvelope<T> {
  data: T;
  meta?: Record<string, unknown>;
  stale?: boolean;
  error: {
    code: string;
    message: string;
    fields?: Record<string, string>;
  } | null;
}

export class ApiError extends Error {
  status: number;
  code: string;
  fields?: Record<string, string>;

  constructor(
    message: string,
    options: { status?: number; code?: string; fields?: Record<string, string> } = {}
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = options.status ?? 500;
    this.code = options.code ?? 'UNKNOWN_ERROR';
    this.fields = options.fields;
  }
}

let authToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;
let accountLockedHandler: (() => void) | null = null;

export const setAuthToken = (token: string | null) => {
  authToken = token;
};

export const getAuthToken = (): string | null => authToken;

export const setUnauthorizedHandler = (handler: (() => void) | null) => {
  unauthorizedHandler = handler;
};

export const setAccountLockedHandler = (handler: (() => void) | null) => {
  accountLockedHandler = handler;
};

/** Sinh khoá idempotency duy nhất cho từng hành động (vd 'cancel', 'order'). */
export const generateIdempotencyKey = (prefix = 'req'): string => {
  const random = Math.random().toString(36).slice(2, 10);
  const time = Date.now().toString(36);
  return `${prefix}-${time}-${random}`;
};

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  params?: Record<string, string | number | boolean | undefined | null>;
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** Gửi kèm header Idempotency-Key cho hành động có thể retry an toàn. */
  idempotencyKey?: string;
  /** Không gọi handler đăng xuất khi gặp 401 (vd logout best-effort). */
  skipAuthRedirect?: boolean;
}

const buildUrl = (
  baseUrl: string,
  path: string,
  params?: Record<string, string | number | boolean | undefined | null>
): string => {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${baseUrl}${cleanPath}`;
  if (!params) return url;

  const searchParams = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      searchParams.append(key, String(value));
    }
  });
  const queryString = searchParams.toString();
  return queryString ? `${url}?${queryString}` : url;
};

const isEnvelope = <T>(payload: unknown): payload is ApiEnvelope<T> =>
  typeof payload === 'object' &&
  payload !== null &&
  'data' in payload &&
  'error' in payload;

export async function requestJson<T>(
  baseUrl: string,
  path: string,
  options: RequestOptions = {}
): Promise<{ data: T; message?: string; meta?: Record<string, unknown> }> {
  const {
    method = 'GET',
    body,
    params,
    headers = {},
    timeoutMs = API_TIMEOUT_MS,
    idempotencyKey,
    skipAuthRedirect = false,
  } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const requestHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...headers,
  };

  if (body !== undefined && !(body instanceof FormData)) {
    requestHeaders['Content-Type'] = 'application/json';
  }
  if (idempotencyKey) {
    requestHeaders['Idempotency-Key'] = idempotencyKey;
  }
  if (authToken) {
    requestHeaders.Authorization = `Bearer ${authToken}`;
  }

  try {
    const response = await fetch(buildUrl(baseUrl, path, params), {
      method,
      headers: requestHeaders,
      body:
        body === undefined
          ? undefined
          : body instanceof FormData
            ? body
            : JSON.stringify(body),
      signal: controller.signal,
    });

    const rawText = await response.text();
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }
    const envelope = isEnvelope<unknown>(parsed) ? parsed : null;

    // Chỉ coi là hết phiên khi request đã có token; 401 lúc đăng nhập là sai mật khẩu.
    if (response.status === 401 && authToken && !skipAuthRedirect) {
      unauthorizedHandler?.();
      throw new ApiError('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.', {
        status: 401,
        code: 'UNAUTHORIZED',
      });
    }

    // Tài khoản bị khoá giữa phiên: báo riêng để AppContext xoá token và về màn đăng nhập.
    if (response.status === 403 && envelope?.error?.code === 'ACCOUNT_LOCKED') {
      if (authToken && !skipAuthRedirect) {
        accountLockedHandler?.();
      }
      throw new ApiError(envelope.error.message || 'Tài khoản đã bị khoá.', {
        status: 403,
        code: 'ACCOUNT_LOCKED',
        fields: envelope.error.fields,
      });
    }

    if (!response.ok) {
      const topLevelMessage =
        envelope && typeof (envelope as { message?: unknown }).message === 'string'
          ? (envelope as { message?: string }).message
          : undefined;
      const errMsg =
        envelope?.error?.message ||
        topLevelMessage ||
        (typeof parsed === 'object' && parsed !== null && 'message' in parsed
          ? String((parsed as { message: unknown }).message)
          : null) ||
        `Yêu cầu thất bại (mã ${response.status})`;

      throw new ApiError(errMsg, {
        status: response.status,
        code: envelope?.error?.code ?? `HTTP_${response.status}`,
        fields: envelope?.error?.fields,
      });
    }

    if (isEnvelope<T>(parsed)) {
      if (parsed.error) {
        throw new ApiError(parsed.error.message || 'Thao tác không thành công.', {
          status: response.status,
          code: parsed.error.code ?? 'BUSINESS_ERROR',
          fields: parsed.error.fields,
        });
      }
      const envelopeMessage =
        typeof parsed.meta?.message === 'string' ? parsed.meta.message : undefined;
      return { data: parsed.data, message: envelopeMessage, meta: parsed.meta };
    }

    return { data: parsed as T };
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    if (error instanceof Error && error.name === 'AbortError') {
      throw new ApiError('Kết nối máy chủ quá thời gian quy định. Vui lòng thử lại.', {
        status: 408,
        code: 'TIMEOUT',
      });
    }
    throw new ApiError('Không thể kết nối tới máy chủ. Kiểm tra lại mạng hoặc API URL.', {
      status: 0,
      code: 'NETWORK_ERROR',
    });
  } finally {
    clearTimeout(timer);
  }
}
