/**
 * Lỗi có mã HTTP + mã lỗi nghiệp vụ. Error handler chuyển thành envelope chuẩn v1
 * `{ data: null, error: { code, message, fields? } }`.
 */
export class AppError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const badRequest = (message, fields) =>
  new AppError(400, 'VALIDATION_ERROR', message, fields);

export const unauthorized = (message = 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.') =>
  new AppError(401, 'UNAUTHORIZED', message);

export const forbidden = (message) => new AppError(403, 'FORBIDDEN', message);

export const notFound = (message) => new AppError(404, 'NOT_FOUND', message);

export const conflict = (code, message) => new AppError(409, code, message);

export const hasFields = (fields) => Object.keys(fields).length > 0;
