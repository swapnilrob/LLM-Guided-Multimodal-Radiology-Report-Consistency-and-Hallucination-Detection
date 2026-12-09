import API from './axios';

// GET /api/announcements/active — announcements for the current user's role
export const getActiveAnnouncements = async () => {
  const res = await API.get('/announcements/active');
  return res.data;
};
