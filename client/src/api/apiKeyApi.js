import API from './axios';

// F45 — keys for the institutional REST API
export const getApiKeys = async () => (await API.get('/api-keys')).data;
export const createApiKey = async (data) => (await API.post('/api-keys', data)).data;
export const revokeApiKey = async (id) => (await API.patch(`/api-keys/${id}/revoke`)).data;
