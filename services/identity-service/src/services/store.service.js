import crypto from 'node:crypto';
import { config } from '../config/index.js';
import { sessionRepository } from '../repositories/session.repository.js';
import { storeRepository } from '../repositories/store.repository.js';
import { userRepository } from '../repositories/user.repository.js';
import { AppError } from '../utils/errors.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';

const normalizeText = (value) => (typeof value === 'string' ? value.trim() : '');
const VALID_STATUSES = ['ACTIVE', 'INACTIVE'];

const parseCoordinate = (value, min, max, fieldName) => {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < min || num > max) {
    throw new AppError(400, 'VALIDATION_ERROR', `Tọa độ ${fieldName} không hợp lệ.`);
  }
  return num;
};

export const createStoreService = ({
  storeRepo = storeRepository,
  userRepo = userRepository,
  sessionRepo = sessionRepository,
} = {}) => ({
  async listStores(query = {}) {
    const pagination = parsePagination(query);
    const filters = {
      keyword: normalizeText(query.keyword || query.name) || undefined,
      status: normalizeText(query.status) || undefined,
    };

    const { items, total } = await storeRepo.findAll(filters, pagination);
    return {
      data: items,
      meta: buildPaginationMeta(pagination.page, pagination.size, total),
    };
  },

  async getStoreById(storeId) {
    const store = await storeRepo.findById(storeId);
    if (!store) {
      throw new AppError(404, 'STORE_NOT_FOUND', 'Không tìm thấy chi nhánh.');
    }
    return store;
  },

  async createStore(payload = {}) {
    const name = normalizeText(payload.name);
    const address = normalizeText(payload.address);
    const phone = normalizeText(payload.phone) || null;
    const lat = parseCoordinate(payload.lat, -90, 90, 'lat');
    const lng = parseCoordinate(payload.lng, -180, 180, 'lng');
    const status = normalizeText(payload.status || 'ACTIVE').toUpperCase();

    if (!name) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Tên chi nhánh không được để trống.');
    }
    if (!address) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Địa chỉ chi nhánh không được để trống.');
    }
    if (!VALID_STATUSES.includes(status)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Trạng thái phải là ACTIVE hoặc INACTIVE.');
    }

    const id = `str_${crypto.randomUUID().slice(0, 8)}`;
    return storeRepo.create({ id, name, address, phone, lat, lng, status });
  },

  async updateStore(storeId, payload = {}) {
    const existing = await storeRepo.findById(storeId);
    if (!existing) {
      throw new AppError(404, 'STORE_NOT_FOUND', 'Không tìm thấy chi nhánh.');
    }

    const patch = {};

    if ('name' in payload) {
      const name = normalizeText(payload.name);
      if (!name) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Tên chi nhánh không được để trống.');
      }
      patch.name = name;
    }
    if ('address' in payload) {
      const address = normalizeText(payload.address);
      if (!address) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Địa chỉ chi nhánh không được để trống.');
      }
      patch.address = address;
    }
    if ('phone' in payload) {
      patch.phone = normalizeText(payload.phone) || null;
    }
    if ('lat' in payload) {
      patch.lat = parseCoordinate(payload.lat, -90, 90, 'lat');
    }
    if ('lng' in payload) {
      patch.lng = parseCoordinate(payload.lng, -180, 180, 'lng');
    }
    if ('status' in payload) {
      const status = normalizeText(payload.status).toUpperCase();
      if (!VALID_STATUSES.includes(status)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Trạng thái phải là ACTIVE hoặc INACTIVE.');
      }
      patch.status = status;
    }

    return storeRepo.update(storeId, patch);
  },

  async deleteStore(storeId) {
    const existing = await storeRepo.findById(storeId);
    if (!existing) {
      throw new AppError(404, 'STORE_NOT_FOUND', 'Không tìm thấy chi nhánh.');
    }

    const activeUsers = await storeRepo.countActiveUsersByStore(storeId);
    if (activeUsers > 0) {
      throw new AppError(
        409,
        'STORE_HAS_ACTIVE_STAFF',
        'Không thể xóa chi nhánh khi vẫn còn nhân viên đang hoạt động.'
      );
    }

    return storeRepo.deactivate(storeId);
  },

  async listStoreStaff(storeId, query = {}) {
    const store = await storeRepo.findById(storeId);
    if (!store) {
      throw new AppError(404, 'STORE_NOT_FOUND', 'Không tìm thấy chi nhánh.');
    }

    const pagination = parsePagination(query);
    const filters = {
      role: normalizeText(query.role) || undefined,
      status: normalizeText(query.status) || undefined,
      keyword: normalizeText(query.keyword) || undefined,
    };

    const { items, total } = await userRepo.findStaffByStore(storeId, filters, pagination);
    return {
      data: items,
      meta: buildPaginationMeta(pagination.page, pagination.size, total),
    };
  },

  async listOnDutyStaff(storeId, query = {}) {
    const store = await storeRepo.findById(storeId);
    if (!store) {
      throw new AppError(404, 'STORE_NOT_FOUND', 'Không tìm thấy chi nhánh.');
    }

    const pagination = parsePagination(query);
    const { items, total } = await sessionRepo.findOnDutyCashiers(
      storeId,
      config.onDutyWindowMinutes,
      pagination
    );

    return {
      data: items,
      meta: buildPaginationMeta(pagination.page, pagination.size, total),
    };
  },

  async listActiveStoresInternal() {
    return storeRepo.findAllActiveBrief();
  },

  async getOnDutySummaryInternal(storeId) {
    const store = await storeRepo.findById(storeId);
    if (!store) {
      throw new AppError(404, 'STORE_NOT_FOUND', 'Không tìm thấy chi nhánh.');
    }
    const { items, total } = await sessionRepo.findOnDutyCashiers(
      storeId,
      config.onDutyWindowMinutes,
      { offset: 0, size: 100 }
    );
    return {
      storeId: store.storeId,
      storeName: store.name,
      onDutyCount: total,
      windowMinutes: config.onDutyWindowMinutes,
      staff: items,
    };
  },
});

export const storeService = createStoreService();
