import {
  ApiError,
  getAuthToken,
  requestJson,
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
});

describe('requestJson — đường thành công', () => {
  test('bóc envelope { success, data, message }', async () => {
    fetchMock.mockResolvedValue(mockResponse(200, { success: true, data: { id: 7 }, message: 'OK' }));

    const res = await requestJson<{ id: number }>(BASE, '/products/7');

    expect(res.data).toEqual({ id: 7 });
    expect(res.message).toBe('OK');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('nối query string và bỏ qua tham số rỗng', async () => {
    fetchMock.mockResolvedValue(mockResponse(200, { success: true, data: [] }));

    await requestJson(BASE, '/inventory', {
      params: { branchId: 2, q: 'sữa', empty: '', missing: undefined, none: null },
    });

    expect(fetchMock.mock.calls[0][0]).toBe('http://api.test/inventory?branchId=2&q=s%E1%BB%AFa');
  });

  test('tự gắn header Authorization khi đã có token', async () => {
    setAuthToken('token-abc');
    fetchMock.mockResolvedValue(mockResponse(200, { success: true, data: {} }));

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
        success: false,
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

  test('envelope success:false dù HTTP 200 vẫn là lỗi nghiệp vụ', async () => {
    fetchMock.mockResolvedValue(
      mockResponse(200, { success: false, error: { code: 'OUT_OF_STOCK', message: 'Không đủ tồn kho' } })
    );

    const error = await requestJson(BASE, '/orders', { method: 'POST', body: {} }).catch((e) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('OUT_OF_STOCK');
  });

  test('401 khi đã đăng nhập thì gọi handler đăng xuất và báo UNAUTHORIZED', async () => {
    const onUnauthorized = jest.fn();
    setAuthToken('token-cu');
    setUnauthorizedHandler(onUnauthorized);
    fetchMock.mockResolvedValue(mockResponse(401, { success: false, message: 'hết hạn' }));

    const error = await requestJson(BASE, '/orders').catch((e) => e);

    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(error.code).toBe('UNAUTHORIZED');
    expect(error.status).toBe(401);
  });

  test('401 lúc chưa có token (đang đăng nhập sai mật khẩu) thì KHÔNG gọi handler', async () => {
    const onUnauthorized = jest.fn();
    setUnauthorizedHandler(onUnauthorized);
    fetchMock.mockResolvedValue(mockResponse(401, { success: false, error: { message: 'Sai mật khẩu' } }));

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
    fetchMock.mockResolvedValue(mockResponse(200, { success: true, data: {} }));

    await requestJson(BASE, '/products', { method: 'POST', body: { sku: 'SP01' } });

    const init = fetchMock.mock.calls[0][1];
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"sku":"SP01"}');
    expect(init.headers['Content-Type']).toBe('application/json');
  });
});
