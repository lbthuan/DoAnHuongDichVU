/** Cấu hình Jest cho Expo (react-native). Chạy: npm test */
module.exports = {
  preset: 'jest-expo',
  testMatch: ['<rootDir>/tests/**/*.test.ts?(x)'],
  clearMocks: true,
};
