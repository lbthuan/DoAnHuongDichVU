/**
 * Chuẩn hóa Response JSON toàn hệ thống theo Đặc tả API (FR-GW-03).
 */
export const sendSuccess = (res, { data = null, meta, stale, statusCode = 200 } = {}) => {
  const payload = { data };
  if (meta !== undefined) payload.meta = meta;
  if (typeof stale === 'boolean') payload.stale = stale;
  payload.error = null;
  return res.status(statusCode).json(payload);
};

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

