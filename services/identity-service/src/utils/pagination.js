/**
 * Phân trang chuẩn NFR-11: page mặc định 1, size mặc định 20, tối đa 100.
 */
export const parsePagination = (query = {}) => {
  const rawPage = Number(query.page);
  const rawSize = Number(query.size);

  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const size =
    Number.isInteger(rawSize) && rawSize >= 1 ? Math.min(rawSize, 100) : 20;

  return {
    page,
    size,
    offset: (page - 1) * size,
  };
};

export const buildPaginationMeta = (page, size, total) => ({
  page,
  size,
  total,
  totalPages: total > 0 ? Math.ceil(total / size) : 0,
});
