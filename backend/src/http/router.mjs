/**
 * Router tối giản: ghép method + path, hỗ trợ `:param`.
 * Không phụ thuộc framework ngoài; đủ dùng cho ~24 endpoint của app.
 */
export const createRouter = () => {
  const routes = [];

  /**
   * Mỗi route phải khai báo quyền tương ứng (`permission: null` nếu chỉ cần
   * đăng nhập), để không endpoint nào vô tình bỏ qua bảng phân quyền.
   */
  const add = (method, pattern, handler, options = {}) => {
    const isPublic = !!options.public;
    const isInternal = !!options.internal;
    if (!isPublic && !isInternal && !('permission' in options)) {
      throw new Error(
        `Route ${method} ${pattern} chưa khai báo permission (dùng { permission: null } nếu không cần quyền).`
      );
    }
    routes.push({
      method,
      segments: pattern.split('/').filter(Boolean),
      handler,
      public: isPublic,
      internal: isInternal,
      roles: Array.isArray(options.roles) ? options.roles : null,
      permission: options.permission ?? null,
    });
  };

  /**
   * Trả `{ route, params }`. Nếu path khớp nhưng sai method,
   * `methodNotAllowed: true` để app trả 405 thay vì 404.
   */
  const match = (method, pathname) => {
    let segments;
    try {
      segments = pathname.split('/').filter(Boolean).map((segment) => decodeURIComponent(segment));
    } catch {
      return { route: null, params: null, badRequest: true };
    }

    let pathMatched = false;

    for (const route of routes) {
      if (route.segments.length !== segments.length) continue;

      const params = {};
      let matched = true;
      for (let index = 0; index < route.segments.length; index += 1) {
        const part = route.segments[index];
        if (part.startsWith(':')) {
          params[part.slice(1)] = segments[index];
        } else if (part !== segments[index]) {
          matched = false;
          break;
        }
      }

      if (!matched) continue;
      pathMatched = true;
      if (route.method === method) return { route, params };
    }

    return { route: null, params: null, methodNotAllowed: pathMatched };
  };

  return {
    get: (pattern, handler, options) => add('GET', pattern, handler, options),
    post: (pattern, handler, options) => add('POST', pattern, handler, options),
    patch: (pattern, handler, options) => add('PATCH', pattern, handler, options),
    put: (pattern, handler, options) => add('PUT', pattern, handler, options),
    delete: (pattern, handler, options) => add('DELETE', pattern, handler, options),
    match,
    list: () => routes.map((route) => `${route.method} /${route.segments.join('/')}`),
  };
};
