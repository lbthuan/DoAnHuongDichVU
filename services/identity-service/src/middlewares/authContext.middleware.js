import { AppError } from '../utils/errors.js';
import { decodeBearerToken, isAccessTokenBlacklisted } from '../utils/token.js';

/**
 * Đọc ngữ cảnh xác thực nội bộ do API Gateway gắn sau khi verify JWT (NFR-03).
 */
export const attachAuthContext = (req, _res, next) => {
  const userId = req.headers['x-user-id'];
  const role = req.headers['x-user-role'];
  const storeId = req.headers['x-store-id'];

  if (
    typeof userId === 'string' &&
    userId.trim() !== '' &&
    typeof role === 'string' &&
    role.trim() !== ''
  ) {
    req.auth = {
      userId: userId.trim(),
      role: role.trim(),
      storeId: typeof storeId === 'string' && storeId.trim() !== '' ? storeId.trim() : null,
    };
  } else {
    req.auth = null;
  }

  next();
};

const ensureNotRevoked = async (req) => {
  const decoded = decodeBearerToken(req.headers.authorization);
  if (decoded?.jti && (await isAccessTokenBlacklisted(decoded.jti))) {
    throw new AppError(401, 'TOKEN_REVOKED', 'Token đã bị thu hồi.');
  }
};

export const requireAuth = async (req, _res, next) => {
  try {
    if (!req.auth?.userId || !req.auth?.role) {
      throw new AppError(401, 'UNAUTHORIZED', 'Chưa xác thực người dùng.');
    }
    await ensureNotRevoked(req);
    return next();
  } catch (error) {
    return next(error);
  }
};

export const requireRoles = (...allowedRoles) => async (req, _res, next) => {
  try {
    if (!req.auth?.role) {
      throw new AppError(401, 'UNAUTHORIZED', 'Chưa xác thực người dùng.');
    }
    await ensureNotRevoked(req);
    if (!allowedRoles.includes(req.auth.role)) {
      throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
    }
    return next();
  } catch (error) {
    return next(error);
  }
};

/**
 * BR-ID-04: Manager chỉ được truy cập dữ liệu của chi nhánh trùng với X-Store-Id.
 */
export const assertBranchAccess = (paramName = 'storeId') => (req, _res, next) => {
  if (!req.auth?.role) {
    return next(new AppError(401, 'UNAUTHORIZED', 'Chưa xác thực người dùng.'));
  }
  if (req.auth.role === 'Admin') {
    return next();
  }
  const targetStoreId = req.params?.[paramName] ?? req.query?.[paramName];
  if (
    req.auth.role === 'Manager' &&
    (!req.auth.storeId || (targetStoreId && targetStoreId !== req.auth.storeId))
  ) {
    return next(
      new AppError(403, 'FORBIDDEN', 'Manager chỉ được phép truy cập dữ liệu chi nhánh của mình.')
    );
  }
  return next();
};
