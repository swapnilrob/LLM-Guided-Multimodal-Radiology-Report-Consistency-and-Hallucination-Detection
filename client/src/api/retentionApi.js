import API from './axios';

// F19 — the signed-in user's auto-deletion schedule and the system policy
// Response: { userRetentionDays, systemRetentionDays, effectiveRetentionDays, userOptions }
export const getMyRetention = async () => {
  const res = await API.get('/retention');
  return res.data;
};

// retentionDays: 7 | 30 | 90 | null (keep until I delete them)
export const updateMyRetention = async (retentionDays) => {
  const res = await API.put('/retention', { retentionDays });
  return res.data;
};
