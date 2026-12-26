import API from './axios';

// ── Metrics (F32) ──────────────────────────────────────────
export const getSystemMetrics = () => API.get('/admin/metrics');

// ── Users (F33) ────────────────────────────────────────────
export const getAllUsers      = (params) => API.get('/admin/users', { params });
export const updateUserRole   = (userId, role) => API.patch(`/admin/users/${userId}/role`, { role });
export const suspendUser      = (userId) => API.patch(`/admin/users/${userId}/suspend`);
export const deleteUser       = (userId) => API.delete(`/admin/users/${userId}`);
// action: 'suspend' | 'activate' | 'delete'
export const bulkUserAction   = (userIds, action) => API.post('/admin/users/bulk', { userIds, action });
export const getUserActivity  = (userId) => API.get(`/admin/users/${userId}/activity`);
export const resetUserPassword = (userId) => API.post(`/admin/users/${userId}/reset-password`);

// ── Audit Logs (F35) ───────────────────────────────────────
export const getAuditLogs     = (params) => API.get('/admin/audit-logs', { params });

// ── Announcements (F37) ────────────────────────────────────
export const getAnnouncements    = () => API.get('/admin/announcements');
export const createAnnouncement  = (data) => API.post('/admin/announcements', data);
export const deleteAnnouncement  = (id) => API.delete(`/admin/announcements/${id}`);

// ── Model Config (F34) ─────────────────────────────────────
export const getModelConfig    = () => API.get('/admin/model-config');
export const updateModelConfig = (data) => API.put('/admin/model-config', data);

// ── Quota (F36) ────────────────────────────────────────────
// changes: { quotaMB?, monthlyAnalyses? } — monthlyAnalyses null = no limit of their own
export const updateUserQuota = (userId, changes) => API.patch(`/admin/users/${userId}/quota`, changes);
export const updateRoleQuota = (role, changes) => API.patch('/admin/quotas/role', { role, ...changes });
export const getTeamQuotas   = () => API.get('/admin/teams');
export const updateTeamQuota = (teamId, quotaMB) => API.patch(`/admin/teams/${teamId}/quota`, { quotaMB });

// ── Feedback (F38) ─────────────────────────────────────────
export const getFeedback = (params) => API.get('/admin/feedback', { params });

// ── AI verdict statistics (F44) ────────────────────────────
export const getFeedbackStats = () => API.get('/admin/feedback-stats');

// ── Research Export (F39) ──────────────────────────────────
export const getResearchExport = (params) => API.get('/admin/research-export', { params });

// ── Data retention policy (F19) ────────────────────────────
export const getRetentionPolicy    = () => API.get('/admin/retention-policy');
export const updateRetentionPolicy = (retentionDays) => API.put('/admin/retention-policy', { retentionDays });
