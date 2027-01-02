/**
 * Băm & kiểm tra mật khẩu.
 * - Hash mới: bcrypt (theo đặc tả BR-ID-02).
 * - Vẫn xác minh được hash scrypt cũ (`scrypt$...`) để không khoá tài khoản cũ.
 */
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

const KEY_LENGTH = 64;
const SALT_BYTES = 16;
const BCRYPT_ROUNDS = 10;

export const hashPassword = (password) => bcrypt.hashSync(String(password), BCRYPT_ROUNDS);

const TEMP_PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const TEMP_PASSWORD_LENGTH = 8;

/** Tạo mật khẩu tạm ngẫu nhiên 8 ký tự (bỏ ký tự dễ nhầm 0/O/1/l/I). */
export const generateTemporaryPassword = (length = TEMP_PASSWORD_LENGTH) => {
  let password = '';
  for (let index = 0; index < length; index += 1) {
    password += TEMP_PASSWORD_ALPHABET[crypto.randomInt(TEMP_PASSWORD_ALPHABET.length)];
  }
  return password;
};

const HEX_EVEN_PATTERN = /^(?:[0-9a-f]{2})+$/i;

const verifyScrypt = (stored, password) => {
  const [scheme, saltHex, hashHex] = String(stored).split('$');
  if (scheme !== 'scrypt' || !HEX_EVEN_PATTERN.test(saltHex || '') || !HEX_EVEN_PATTERN.test(hashHex || '')) {
    return false;
  }
  try {
    const expected = Buffer.from(hashHex, 'hex');
    if (expected.length === 0) return false;
    const actual = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), expected.length);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
};

export const verifyPassword = (stored, password) => {
  if (typeof stored !== 'string' || stored === '') return false;
  if (stored.startsWith('$2a$') || stored.startsWith('$2b$') || stored.startsWith('$2y$')) {
    try {
      return bcrypt.compareSync(String(password), stored);
    } catch {
      return false;
    }
  }
  return verifyScrypt(stored, password);
};
