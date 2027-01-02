import { requestJson } from './apiClient';
import { SERVICE_URLS, USE_MOCK } from './config';

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  message: string;
  targetPath?: string;
  entityType?: string;
  entityId?: string;
  isRead: boolean;
  readAt?: string;
  createdAt: string;
}

export interface NotificationList {
  items: AppNotification[];
  unreadCount: number;
}

export const notificationService = {
  async list(): Promise<NotificationList> {
    if (USE_MOCK) return { items: [], unreadCount: 0 };
    const { data } = await requestJson<NotificationList>(
      SERVICE_URLS.NOTIFICATIONS,
      '/api/v1/notifications',
      { params: { limit: 50 } }
    );
    return data;
  },

  async markRead(id: string): Promise<void> {
    if (USE_MOCK) return;
    await requestJson(
      SERVICE_URLS.NOTIFICATIONS,
      `/api/v1/notifications/${encodeURIComponent(id)}/read`,
      { method: 'PATCH' }
    );
  },

  async markAllRead(): Promise<void> {
    if (USE_MOCK) return;
    await requestJson(SERVICE_URLS.NOTIFICATIONS, '/api/v1/notifications/read-all', {
      method: 'PATCH',
    });
  },

  async deleteMany(ids: string[]): Promise<number> {
    if (USE_MOCK) return 0;
    const { data } = await requestJson<{ removed: number }>(
      SERVICE_URLS.NOTIFICATIONS,
      '/api/v1/notifications',
      { method: 'DELETE', body: { ids } }
    );
    return data.removed;
  },
};
