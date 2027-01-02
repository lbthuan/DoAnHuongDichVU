import {
  ApiError,
  generateIdempotencyKey,
  getAuthToken,
  requestJson,
  setAccountLockedHandler,
  setAuthToken,
  setUnauthorizedHandler,
} from '../src/services/api/apiClient';

const BASE = 'http://api.test';

/** Giả lập Response của fetch. */
const mockResponse = (status: number, payload: unknown) => ({
  status,
  ok: status >= 200 && status < 300,
  text: async () => (typeof payload === 'string' ? payload : JSON.stringify(payload)),
});

let fetchMock: jest.Mock;

beforeEach(() => {
  fetchMock = jest.fn();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  setAuthToken(null);
  setUnauthorizedHandler(null);
  setAccountLockedHandler(null);
});

describe('requestJson — đường thành công', () => {
  test('bóc envelope v1 { data, meta.message, error: null }', async () => {
    fetchMock.mockResolvedValue(
      mockResponse(200, { data: { id: 7 }, meta: { message: 'OK' }, error: null })
    );

    const res = await requestJson<{ id: number }>(BASE, '/products/7');

    expect(res.data).toEqual({ id: 7 });
    expect(res.message).toBe('OK');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('meta.message được đưa ra ngoài để Toast đọc, meta khác rỗng vẫn không lỗi', async () => {
    fetchMock.mockResolvedValue(
      mockResponse(200, { data: { ok: true }, meta: { total: 3 }, error: null })
    );

    const res = await requestJson<{ ok: boolean }>(BASE, '/items');

    expect(res.data).toEqual({ ok: true });
    expect(res.message).toBeUndefined();
  });

  test('nối query string và bỏ qua tham số rỗng', async () => {
    fetchMock.mockResolvedValue(mockResponse(200, { data: [], error: null }));

    await requestJson(BASE, '/inventory', {
      params: { branchId: 2, q: 'sữa', empty: '', missing: undefined, none: null },
    });

    expect(fetchMock.mock.calls[0][0]).toBe('http://api.test/inventory?branchId=2&q=s%E1%BB%AFa');
  });

  test('tự gắn header Authorization khi đã có token', async () => {
    setAuthToken('token-abc');
    fetchMock.mockResolvedValue(mockResponse(200, { data: {}, error: null }));

    await requestJson(BASE, '/me');

    expect(getAuthToken()).toBe('token-abc');
    const init = fetchMock.mock.calls[0][1];
    expect(init.headers.Authorization).toBe('Bearer token-abc');
  });
});

describe('requestJson — ánh xạ lỗi', () => {
  test('HTTP 400 kèm fields được giữ nguyên cho form hiển thị', async () => {
    fetchMock.mockResolvedValue(
      mockResponse(400, {
        data: null,
        error: { code: 'VALIDATION_ERROR', message: 'Dữ liệu không hợp lệ', fields: { price: 'Giá phải > 0' } },
      })
    );

    await expect(requestJson(BASE, '/products', { method: 'PUT', body: {} })).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Dữ liệu không hợp lệ',
      fields: { price: 'Giá phải > 0' },
    });
  });

  test('HTTP 200 nhưng error khác null vẫn là lỗi nghiệp vụ', async () => {
    fetchMock.mockResolvedValue(
      mockResponse(200, {
        data: null,
        error: { code: 'OUT_OF_STOCK', message: 'Không đủ tồn kho' },
      })
    );

    const error = await requestJson(BASE, '/orders', { method: 'POST', body: {} }).catch((e) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('OUT_OF_STOCK');
  });

  test('403 ACCOUNT_LOCKED là lỗi nghiệp vụ riêng, KHÔNG gọi handler đăng xuất', async () => {
    const onUnauthorized = jest.fn();
    setAuthToken('token-cu');
    setUnauthorizedHandler(onUnauthorized);
    fetchMock.mockResolvedValue(
      mockResponse(403, {
        data: null,
        error: { code: 'ACCOUNT_LOCKED', message: 'Tài khoản đã bị khoá.' },
      })
    );

    const error = await requestJson(BASE, '/orders').catch((e) => e);

    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(403);
    expect(error.code).toBe('ACCOUNT_LOCKED');
    expect(error.message).toBe('Tài khoản đã bị khoá.');
  });

  test('403 ACCOUNT_LOCKED gọi handler tài khoản bị khoá riêng, KHÔNG gọi handler 401', async () => {
    const onUnauthorized = jest.fn();
    const onLocked = jest.fn();
    setAuthToken('token-cu');
    setUnauthorizedHandler(onUnauthorized);
    setAccountLockedHandler(onLocked);
    fetchMock.mockResolvedValue(
      mockResponse(403, {
        data: null,
        error: { code: 'ACCOUNT_LOCKED', message: 'Tài khoản đã bị khoá.' },
      })
    );

    const error = await requestJson(BASE, '/orders').catch((e) => e);

    expect(onLocked).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(403);
    expect(error.code).toBe('ACCOUNT_LOCKED');
    expect(error.message).toBe('Tài khoản đã bị khoá.');
  });

  test('403 ACCOUNT_LOCKED khi chưa có token (màn đăng nhập) không gọi handler', async () => {
    const onLocked = jest.fn();
    setAccountLockedHandler(onLocked);
    fetchMock.mockResolvedValue(
      mockResponse(403, {
        data: null,
        error: { code: 'ACCOUNT_LOCKED', message: 'Tài khoản đã bị khoá.' },
      })
    );

    const error = await requestJson(BASE, '/auth/login', { method: 'POST', body: {} }).catch(
      (e) => e
    );

    expect(onLocked).not.toHaveBeenCalled();
    expect(error.status).toBe(403);
    expect(error.code).toBe('ACCOUNT_LOCKED');
  });

  test('Idempotency-Key được gửi thành header khi truyền vào request', async () => {
    fetchMock.mockResolvedValue(mockResponse(200, { data: {}, error: null }));

    await requestJson(BASE, '/orders/o1/cancel', {
      method: 'POST',
      idempotencyKey: 'cancel-abc',
      body: { reason: 'Khách đổi ý' },
    });

    const init = fetchMock.mock.calls[0][1];
    expect(init.headers['Idempotency-Key']).toBe('cancel-abc');
    expect(init.method).toBe('POST');
  });

  test('generateIdempotencyKey sinh key duy nhất theo prefix', () => {
    const a = generateIdempotencyKey('cancel');
    const b = generateIdempotencyKey('cancel');
    expect(a).toMatch(/^cancel-/);
    expect(b).toMatch(/^cancel-/);
    expect(a).not.toBe(b);
  });

  test('401 khi đã đăng nhập thì gọi handler đăng xuất và báo UNAUTHORIZED', async () => {
    const onUnauthorized = jest.fn();
    setAuthToken('token-cu');
    setUnauthorizedHandler(onUnauthorized);
    fetchMock.mockResolvedValue(
      mockResponse(401, {
        data: null,
        error: { code: 'UNAUTHORIZED', message: 'hết hạn' },
      })
    );

    const error = await requestJson(BASE, '/orders').catch((e) => e);

    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(error.code).toBe('UNAUTHORIZED');
    expect(error.status).toBe(401);
  });

  test('401 lúc chưa có token (đang đăng nhập sai mật khẩu) thì KHÔNG gọi handler', async () => {
    const onUnauthorized = jest.fn();
    setUnauthorizedHandler(onUnauthorized);
    fetchMock.mockResolvedValue(
      mockResponse(401, {
        data: null,
        error: { code: 'INVALID_CREDENTIALS', message: 'Sai mật khẩu' },
      })
    );

    const error = await requestJson(BASE, '/auth/login', { method: 'POST', body: {} }).catch((e) => e);

    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(error.status).toBe(401);
    expect(error.message).toBe('Sai mật khẩu');
  });

  test('mất mạng được quy về NETWORK_ERROR, không ném lỗi thô của fetch', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    const error = await requestJson(BASE, '/products').catch((e) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('NETWORK_ERROR');
    expect(error.status).toBe(0);
  });

  test('body JSON được stringify và gắn Content-Type', async () => {
    fetchMock.mockResolvedValue(mockResponse(200, { data: {}, error: null }));

    await requestJson(BASE, '/products', { method: 'POST', body: { sku: 'SP01' } });

    const init = fetchMock.mock.calls[0][1];
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"sku":"SP01"}');
    expect(init.headers['Content-Type']).toBe('application/json');
  });
});
