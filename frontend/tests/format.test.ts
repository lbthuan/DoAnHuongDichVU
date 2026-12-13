import {
  ACTIVE_WINDOW_MS,
  formatCompactCurrency,
  formatCurrency,
  formatDate,
  formatDateTime,
  formatRelativeActivity,
  formatTime,
  isInCurrentMonth,
  isRecentlyActive,
  isToday,
  isWithinLastDays,
  lastActiveMs,
  toDate,
} from '../src/utils/format';

/** Cố định "bây giờ" = 2026-12-13T12:00:00 giờ máy để test không phụ thuộc ngày chạy. */
const NOW = new Date(2026, 11, 13, 12, 0, 0).getTime();

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
});

afterEach(() => {
  jest.restoreAllMocks();
});

const ago = (ms: number) => new Date(NOW - ms).toISOString();

describe('định dạng tiền', () => {
  test('formatCurrency thêm dấu chấm phân cách và ký hiệu đ', () => {
    expect(formatCurrency(12580000)).toBe('12.580.000đ');
    expect(formatCurrency(0)).toBe('0đ');
    expect(formatCurrency(1999.6)).toBe('2.000đ'); // làm tròn
  });

  test('formatCompactCurrency: tỷ / triệu / nghìn / đồng', () => {
    expect(formatCompactCurrency(2_500_000_000)).toBe('2,5 tỷ');
    expect(formatCompactCurrency(12_580_000)).toBe('12,6 tr');
    expect(formatCompactCurrency(7_400)).toBe('7k');
    expect(formatCompactCurrency(850)).toBe('850đ');
  });

  // Số dưới 1 triệu mà làm tròn lên 1000k thì phải hiển thị "1 tr", không phải "1000k"
  test('formatCompactCurrency: 999.950đ không được hiện thành "1000k"', () => {
    expect(formatCompactCurrency(999_950)).toBe('1 tr');
  });
});

describe('định dạng ngày giờ', () => {
  test('formatDate / formatTime / formatDateTime', () => {
    const value = new Date(2026, 10, 28, 10, 42);
    expect(formatDate(value)).toBe('28/11/2026');
    expect(formatTime(value)).toBe('10:42');
    expect(formatDateTime(value)).toBe('28/11/2026 · 10:42');
  });

  test('giá trị hỏng trả về chuỗi thay thế, không ném lỗi', () => {
    expect(toDate('không phải ngày')).toBeNull();
    expect(formatDate('không phải ngày')).toBe('--/--/----');
    expect(formatTime('không phải ngày')).toBe('--:--');
    expect(formatDateTime('không phải ngày')).toBe('--');
  });

  test('isToday đúng với hôm nay, sai với hôm qua', () => {
    expect(isToday(new Date(2026, 11, 13, 1, 0))).toBe(true);
    expect(isToday(new Date(2026, 11, 12, 23, 59))).toBe(false);
  });

  test('isWithinLastDays chỉ nhận quá khứ trong khoảng N ngày', () => {
    expect(isWithinLastDays(ago(60 * 60 * 1000), 7)).toBe(true);
    expect(isWithinLastDays(ago(8 * 24 * 60 * 60 * 1000), 7)).toBe(false);
    expect(isWithinLastDays(new Date(NOW + 60_000).toISOString(), 7)).toBe(false);
  });

  test('isInCurrentMonth theo tháng hiện tại', () => {
    expect(isInCurrentMonth(new Date(2026, 11, 1))).toBe(true);
    expect(isInCurrentMonth(new Date(2026, 10, 30))).toBe(false);
  });
});

describe('trạng thái hoạt động của tài khoản', () => {
  test('lastActiveMs trả null khi thiếu/không hợp lệ, 0 khi ở tương lai', () => {
    expect(lastActiveMs(undefined)).toBeNull();
    expect(lastActiveMs('rác')).toBeNull();
    expect(lastActiveMs(new Date(NOW + 5 * 60_000).toISOString())).toBe(0);
    expect(lastActiveMs(ago(90_000))).toBe(90_000);
  });

  test('isRecentlyActive dùng đúng ngưỡng 30 phút', () => {
    expect(isRecentlyActive(ago(ACTIVE_WINDOW_MS - 1_000))).toBe(true);
    expect(isRecentlyActive(ago(ACTIVE_WINDOW_MS + 1_000))).toBe(false);
    expect(isRecentlyActive(undefined)).toBe(false);
  });

  test('formatRelativeActivity: phút / giờ / ngày', () => {
    expect(formatRelativeActivity(undefined)).toBe('Chưa hoạt động');
    expect(formatRelativeActivity(ago(20_000))).toBe('Vừa hoạt động');
    expect(formatRelativeActivity(ago(5 * 60_000))).toBe('5 phút trước');
    expect(formatRelativeActivity(ago(3 * 60 * 60_000))).toBe('3 giờ trước');
    expect(formatRelativeActivity(ago(3 * 24 * 60 * 60_000))).toBe('10/12');
  });
});
