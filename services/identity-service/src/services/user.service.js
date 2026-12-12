import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { config } from '../config/index.js';
import { withTransaction } from '../db/connection.js';
import { sessionRepository } from '../repositories/session.repository.js';
import { storeRepository } from '../repositories/store.repository.js';
import { userRepository } from '../repositories/user.repository.js';
import { AppError } from '../utils/errors.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';

export const VALID_ROLES = ['Admin', 'Manager', 'Cashier', 'Customer'];
export const VALID_STATUSES = ['ACTIVE', 'INACTIVE'];
const BRANCH_REQUIRED_ROLES = new Set(['Manager', 'Cashier']);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const normalizeText = (value) => (typeof value === 'string' ? value.trim() : '');

const buildUsernameCandidate = (email) => {
  const local = email.split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32);
  return local || `user_${crypto.randomBytes(3).toString('hex')}`;
};

export const createUserService = ({
  userRepo = userRepository,
  storeRepo = storeRepository,
  sessionRepo = sessionRepository,
  runInTx = withTransaction,
} = {}) => ({
  async listUsers(query = {}) {
    const pagination = parsePagination(query);
    const filters = {
      role: normalizeText(query.role) || undefined,
      storeId: normalizeText(query.storeId) || undefined,
      status: normalizeText(query.status) || undefined,
      keyword: normalizeText(query.keyword) || undefined,
    };

    if (filters.role && !VALID_ROLES.includes(filters.role)) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Vai trò không hợp lệ. Chỉ chấp nhận: ${VALID_ROLES.join(', ')}.`
      );
    }

    const { items, total } = await userRepo.findAll(filters, pagination);
    return {
      data: items,
      meta: buildPaginationMeta(pagination.page, pagination.size, total),
    };
  },

  async getUserById(userId) {
    const user = await userRepo.findById(userId);
    if (!user) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản người dùng.');
    }
    return user;
  },

  async createUser(payload = {}) {
    const fullName = normalizeText(payload.fullName);
    const email = normalizeText(payload.email).toLowerCase();
    const phone = normalizeText(payload.phone) || null;
    const role = normalizeText(payload.role);
    const storeId = normalizeText(payload.storeId) || null;
    const status = normalizeText(payload.status || 'ACTIVE').toUpperCase();
    const password = typeof payload.password === 'string' ? payload.password : '';
    let username = normalizeText(payload.username);

    if (!fullName) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Họ tên không được để trống.');
    }
    if (!email || !EMAIL_PATTERN.test(email)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Email không hợp lệ.');
    }
    if (!password || password.length < 6) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Mật khẩu phải có ít nhất 6 ký tự.');
    }
    if (!VALID_ROLES.includes(role)) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Vai trò không hợp lệ. Chỉ chấp nhận: ${VALID_ROLES.join(', ')}.`
      );
    }
    if (!VALID_STATUSES.includes(status)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Trạng thái phải là ACTIVE hoặc INACTIVE.');
    }

    if (BRANCH_REQUIRED_ROLES.has(role) && !storeId) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Tài khoản vai trò ${role} bắt buộc phải gắn với chi nhánh (storeId).`
      );
    }
    if (storeId) {
      const store = await storeRepo.findById(storeId);
      if (!store) {
        throw new AppError(404, 'STORE_NOT_FOUND', 'Chi nhánh không tồn tại.');
      }
    }

    if (await userRepo.existsByEmail(email)) {
      throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'Email đã được sử dụng.');
    }

    if (!username) {
      username = buildUsernameCandidate(email);
      if (await userRepo.existsByUsername(username)) {
        username = `${username.slice(0, 24)}_${crypto.randomBytes(2).toString('hex')}`;
      }
    } else if (await userRepo.existsByUsername(username)) {
      throw new AppError(409, 'USERNAME_ALREADY_EXISTS', 'Tên đăng nhập đã tồn tại.');
    }

    const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
    const id = `usr_${crypto.randomUUID().slice(0, 8)}`;

    return userRepo.create({
      id,
      username,
      email,
      passwordHash,
      fullName,
      phone,
      role,
      storeId,
      status,
    });
  },

  async updateUser(userId, payload = {}) {
    const existing = await userRepo.findById(userId);
    if (!existing) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản người dùng.');
    }

    const patch = {};

    if ('fullName' in payload) {
      const fullName = normalizeText(payload.fullName);
      if (!fullName) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Họ tên không được để trống.');
      }
      patch.fullName = fullName;
    }

    if ('phone' in payload) {
      patch.phone = normalizeText(payload.phone) || null;
    }

    if ('email' in payload) {
      const email = normalizeText(payload.email).toLowerCase();
      if (!email || !EMAIL_PATTERN.test(email)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Email không hợp lệ.');
      }
      if (email !== existing.email && (await userRepo.existsByEmail(email, userId))) {
        throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'Email đã được sử dụng.');
      }
      patch.email = email;
    }

    if ('username' in payload) {
      const username = normalizeText(payload.username);
      if (!username) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Tên đăng nhập không được để trống.');
      }
      if (
        username.toLowerCase() !== existing.username.toLowerCase() &&
        (await userRepo.existsByUsername(username, userId))
      ) {
        throw new AppError(409, 'USERNAME_ALREADY_EXISTS', 'Tên đăng nhập đã tồn tại.');
      }
      patch.username = username;
    }

    if ('password' in payload && payload.password !== undefined && payload.password !== '') {
      const password = String(payload.password);
      if (password.length < 6) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Mật khẩu phải có ít nhất 6 ký tự.');
      }
      patch.passwordHash = await bcrypt.hash(password, config.bcryptRounds);
    }

    const nextRole = 'role' in payload ? normalizeText(payload.role) : existing.role;
    if ('role' in payload) {
      if (!VALID_ROLES.includes(nextRole)) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Vai trò không hợp lệ. Chỉ chấp nhận: ${VALID_ROLES.join(', ')}.`
        );
      }
      patch.role = nextRole;
    }

    const nextStoreId =
      'storeId' in payload ? normalizeText(payload.storeId) || null : existing.storeId;
    if ('storeId' in payload) {
      if (nextStoreId) {
        const store = await storeRepo.findById(nextStoreId);
        if (!store) {
          throw new AppError(404, 'STORE_NOT_FOUND', 'Chi nhánh không tồn tại.');
        }
      }
      patch.storeId = nextStoreId;
    }

    if (BRANCH_REQUIRED_ROLES.has(nextRole) && !nextStoreId) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Tài khoản vai trò ${nextRole} bắt buộc phải gắn với chi nhánh (storeId).`
      );
    }

    if ('status' in payload) {
      const status = normalizeText(payload.status).toUpperCase();
      if (!VALID_STATUSES.includes(status)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Trạng thái phải là ACTIVE hoặc INACTIVE.');
      }
      patch.status = status;
    }

    return runInTx(async (tx) => {
      const updated = await userRepo.update(userId, patch, tx);
      if (patch.status === 'INACTIVE') {
        await sessionRepo.revokeAllUserTokensAndSessions(userId, tx);
      }
      return updated;
    });
  },

  async deleteUser(userId, actorUserId = null) {
    if (actorUserId && userId === actorUserId) {
      throw new AppError(400, 'SELF_DELETE_FORBIDDEN', 'Không thể tự vô hiệu hóa tài khoản đang đăng nhập.');
    }

    const existing = await userRepo.findById(userId);
    if (!existing) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Không tìm thấy tài khoản người dùng.');
    }

    return runInTx(async (tx) => {
      const deactivated = await userRepo.deactivate(userId, tx);
      await sessionRepo.revokeAllUserTokensAndSessions(userId, tx);
      return deactivated;
    });
  },
});

export const userService = createUserService();
