import API from './axios';

// GET /api/sessions — active sessions; the current one has current: true
export const getMySessions = async () => {
  const res = await API.get('/sessions');
  return res.data;
};

// DELETE /api/sessions/:id — sign out one device
export const revokeSession = async (sessionId) => {
  const res = await API.delete(`/sessions/${sessionId}`);
  return res.data;
};

// POST /api/sessions/revoke-all — sign out of every device, including this one
export const revokeAllSessions = async () => {
  const res = await API.post('/sessions/revoke-all');
  return res.data;
};
