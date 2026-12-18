import { requestV1 } from '../../services/apiClient';

export interface NotificationItem {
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
  items: NotificationItem[];
  unreadCount: number;
}

export const listNotifications = async (limit = 50): Promise<NotificationList> => {
  const res = await requestV1<NotificationList>(`/api/v1/notifications?limit=${limit}`);
  return {
    items: res.data?.items ?? [],
    unreadCount: res.data?.unreadCount ?? 0,
  };
};

export const markNotificationRead = async (id: string): Promise<void> => {
  await requestV1(`/api/v1/notifications/${encodeURIComponent(id)}/read`, {
    method: 'PATCH',
  });
};

export const markAllNotificationsRead = async (): Promise<number> => {
  const res = await requestV1<{ updated: number }>('/api/v1/notifications/read-all', {
    method: 'PATCH',
  });
  return res.data?.updated ?? 0;
};

export const deleteNotifications = async (ids: string[]): Promise<number> => {
  const res = await requestV1<{ removed: number }>('/api/v1/notifications', {
    method: 'DELETE',
    body: { ids },
  });
  return res.data?.removed ?? 0;
};
