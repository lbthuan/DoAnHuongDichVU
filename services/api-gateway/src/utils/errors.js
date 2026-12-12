/**
 * Chuẩn hóa lỗi ứng dụng để middleware trả đúng envelope JSON.
 */
export class AppError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

