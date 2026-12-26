import API from './axios';

// params: { archived: true } for the ones older than 30 days
export const getNotifications = async (params) => {
  const res = await API.get('/notifications', { params });
  return res.data; // { notifications, unreadCount }
};

export const markNotificationRead = async (id) => {
  const res = await API.patch(`/notifications/${id}/read`);
  return res.data;
};

export const markAllNotificationsRead = async () => {
  const res = await API.patch('/notifications/read-all');
  return res.data;
};

export const deleteNotification = async (id) => {
  const res = await API.delete(`/notifications/${id}`);
  return res.data;
};

export const clearNotifications = async () => {
  const res = await API.delete('/notifications');
  return res.data;
};
