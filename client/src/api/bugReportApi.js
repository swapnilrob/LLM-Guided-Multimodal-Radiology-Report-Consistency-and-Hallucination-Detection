import API from './axios';

// F38 — the user's own reports
export const createBugReport = async (data) => (await API.post('/bug-reports', data)).data;
export const getMyBugReports = async () => (await API.get('/bug-reports')).data;
export const replyToBugReport = async (id, text) => (await API.post(`/bug-reports/${id}/replies`, { text })).data;

// Admin inbox
export const getBugReports = async (params) => (await API.get('/admin/bug-reports', { params })).data;
export const updateBugReport = async (id, changes) => (await API.patch(`/admin/bug-reports/${id}`, changes)).data;
export const adminReplyToBugReport = async (id, text) =>
  (await API.post(`/admin/bug-reports/${id}/replies`, { text })).data;
