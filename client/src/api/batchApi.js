import API from './axios';

// F11 — batch analysis
// items: [{ file: File, reportText: string }], options: { name, teamId }
export const createBatch = async (items, { name, teamId } = {}) => {
  const formData = new FormData();
  items.forEach((item) => formData.append('images', item.file));
  formData.append('reports', JSON.stringify(items.map((item) => item.reportText.trim())));
  if (name) formData.append('name', name);
  if (teamId) formData.append('teamId', teamId);
  const res = await API.post('/batches', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return res.data;
};

export const getMyBatches = async () => {
  const res = await API.get('/batches');
  return res.data;
};

export const getBatchById = async (id) => {
  const res = await API.get(`/batches/${id}`);
  return res.data;
};
