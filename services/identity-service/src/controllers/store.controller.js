import { storeService } from '../services/store.service.js';
import { sendSuccess } from '../utils/response.js';

export const createStoreController = (storeSvc = storeService) => ({
  async list(req, res, next) {
    try {
      const result = await storeSvc.listStores(req.query);
      sendSuccess(res, result);
    } catch (error) {
      next(error);
    }
  },

  async getById(req, res, next) {
    try {
      const data = await storeSvc.getStoreById(req.params.storeId);
      sendSuccess(res, { data });
    } catch (error) {
      next(error);
    }
  },

  async create(req, res, next) {
    try {
      const data = await storeSvc.createStore(req.body);
      sendSuccess(res, { data, statusCode: 201 });
    } catch (error) {
      next(error);
    }
  },

  async update(req, res, next) {
    try {
      const data = await storeSvc.updateStore(req.params.storeId, req.body);
      sendSuccess(res, { data });
    } catch (error) {
      next(error);
    }
  },

  async remove(req, res, next) {
    try {
      const data = await storeSvc.deleteStore(req.params.storeId);
      sendSuccess(res, { data });
    } catch (error) {
      next(error);
    }
  },

  async listStaff(req, res, next) {
    try {
      const result = await storeSvc.listStoreStaff(req.params.storeId, req.query);
      sendSuccess(res, result);
    } catch (error) {
      next(error);
    }
  },

  async listOnDutyStaff(req, res, next) {
    try {
      const result = await storeSvc.listOnDutyStaff(req.params.storeId, req.query);
      sendSuccess(res, result);
    } catch (error) {
      next(error);
    }
  },

  async listInternalStores(_req, res, next) {
    try {
      const data = await storeSvc.listActiveStoresInternal();
      sendSuccess(res, { data });
    } catch (error) {
      next(error);
    }
  },

  async getInternalOnDutySummary(req, res, next) {
    try {
      const data = await storeSvc.getOnDutySummaryInternal(req.params.storeId);
      sendSuccess(res, { data });
    } catch (error) {
      next(error);
    }
  },
});

export const storeController = createStoreController();
