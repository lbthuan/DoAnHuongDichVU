export const sendSuccess = (res, { data = null, meta = null, statusCode = 200 } = {}) =>
  res.status(statusCode).json({
    data,
    meta: meta ?? null,
    error: null,
  });

export const sendError = (res, error) => {
  const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
  const code = error?.code || (statusCode >= 500 ? 'INTERNAL_SERVER_ERROR' : 'BAD_REQUEST');
  const message = error?.message || 'Lỗi hệ thống nội bộ.';

  return res.status(statusCode).json({
    data: null,
    error: {
      code,
      message,
    },
  });
};
