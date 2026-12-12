import { AppError } from '../utils/errors.js';
import { sendError } from '../utils/response.js';

export const notFoundHandler = (req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', `Không tìm thấy endpoint ${req.method} ${req.originalUrl}.`));
};

export const errorHandler = (err, _req, res, _next) => {
  if (res.headersSent) return;
  sendError(res, err);
};

