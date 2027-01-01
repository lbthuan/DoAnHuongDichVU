/**
 * Băm & kiểm tra mật khẩu bằng scrypt (module có sẵn của Node) — không cần
 * package ngoài. Định dạng lưu trong CSDL: `scrypt$<salt hex>$<hash hex>`.
 * Tài khoản seed dùng chung mật khẩu `123456`, nhưng CSDL chỉ chứa hash.
 */
import crypto from 'node:crypto';

const KEY_LENGTH = 64;
const SALT_BYTES = 16;

export const hashPassword = (password) => {
  const salt = crypto.randomBytes(SALT_BYTES);
  const hash = crypto.scryptSync(String(password), salt, KEY_LENGTH);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
};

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

export const verifyPassword = (stored, password) => {
  if (typeof stored !== 'string') return false;
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;

  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), expected.length);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
};
