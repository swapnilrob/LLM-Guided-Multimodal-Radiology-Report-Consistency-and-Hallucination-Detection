import API from './axios';

// shareToken: token of a public "view & comment" link the user opened (H9)
const shareHeaders = (shareToken) => (shareToken ? { headers: { 'x-share-token': shareToken } } : {});

export const createComment = async (data, shareToken) => {
  const res = await API.post('/comments', data, shareHeaders(shareToken));
  return res.data;
};

export const getComments = async (analysisId, shareToken) => {
  const res = await API.get(`/comments/${analysisId}`, shareHeaders(shareToken));
  return res.data;
};

export const deleteComment = async (commentId) => {
  const res = await API.delete(`/comments/${commentId}`);
  return res.data;
};

// F43 — people who can be @mentioned on this analysis
export const getParticipants = async (analysisId, shareToken) => {
  const res = await API.get(`/comments/${analysisId}/participants`, shareHeaders(shareToken));
  return res.data.participants;
};
