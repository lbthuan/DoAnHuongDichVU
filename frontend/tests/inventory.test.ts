import { getStockLevel, getStockRatio, STOCK_LEVEL_LABEL } from '../src/utils/inventory';

describe('getStockLevel (ngưỡng cảnh báo tồn kho)', () => {
  test('hết hàng khi tồn <= 0', () => {
    expect(getStockLevel({ currentStock: 0, minThreshold: 10 })).toBe('OUT');
    expect(getStockLevel({ currentStock: -3, minThreshold: 10 })).toBe('OUT');
  });

  test('sắp hết khi tồn <= ngưỡng tối thiểu', () => {
    expect(getStockLevel({ currentStock: 10, minThreshold: 10 })).toBe('LOW');
    expect(getStockLevel({ currentStock: 9, minThreshold: 10 })).toBe('LOW');
  });

  test('còn hàng khi tồn > ngưỡng tối thiểu', () => {
    expect(getStockLevel({ currentStock: 11, minThreshold: 10 })).toBe('OK');
  });

  test('nhãn tiếng Việt khớp với mã trạng thái', () => {
    expect(STOCK_LEVEL_LABEL).toEqual({ OUT: 'Hết hàng', LOW: 'Sắp hết', OK: 'Còn hàng' });
  });
});

describe('getStockRatio (thanh tiến trình tồn kho)', () => {
  test('đầy khi tồn >= 3 lần ngưỡng', () => {
    expect(getStockRatio({ currentStock: 30, minThreshold: 10 })).toBe(1);
    expect(getStockRatio({ currentStock: 99, minThreshold: 10 })).toBe(1);
  });

  test('tỉ lệ tuyến tính ở giữa', () => {
    expect(getStockRatio({ currentStock: 15, minThreshold: 10 })).toBe(0.5);
  });

  test('không âm và không vượt 1', () => {
    expect(getStockRatio({ currentStock: -5, minThreshold: 10 })).toBe(0);
    expect(getStockRatio({ currentStock: 0, minThreshold: 0 })).toBe(0);
  });
});
