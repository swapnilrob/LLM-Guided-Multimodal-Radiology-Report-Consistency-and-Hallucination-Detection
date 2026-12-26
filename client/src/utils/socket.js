import { io } from 'socket.io-client';
import { getStoredToken, refreshAccessToken } from '../api/axios';

const SOCKET_URL = process.env.REACT_APP_SOCKET_URL || 'http://localhost:5000';

let socket = null;
let authRetries = 0;

export const getSocket = () => {
  if (!socket) {
    socket = io(SOCKET_URL, {
      autoConnect: false,
      withCredentials: true,
      // C5 — the server only accepts sockets with a valid access token.
      // A function is used so every (re)connection sends the newest token.
      auth: (cb) => cb({ token: getStoredToken() }),
    });

    socket.on('connect', () => {
      authRetries = 0;
    });

    // The access token may have expired: refresh it once and reconnect
    socket.on('connect_error', async (err) => {
      if (err?.message !== 'auth_failed' && err?.message !== 'auth_required') return;
      if (authRetries >= 1 || !getStoredToken()) return;
      authRetries += 1;
      try {
        await refreshAccessToken();
        socket.connect();
      } catch {
        // signed out — AuthContext handles it
      }
    });
  }
  return socket;
};

export const connectSocket = () => {
  const s = getSocket();
  if (!s.connected && getStoredToken()) {
    s.connect();
  }
  return s;
};

export const disconnectSocket = () => {
  if (socket) {
    socket.disconnect();
  }
};

// Joins the live room of one analysis once the socket is connected.
// shareToken: token of the public link the user opened, if any.
export const joinAnalysisRoom = (analysisId, shareToken = null) => {
  const s = connectSocket();
  const join = () => s.emit('join_analysis', { analysisId, shareToken });
  if (s.connected) join();
  s.on('connect', join); // re-join after a reconnect
  return () => {
    s.off('connect', join);
    if (s.connected) s.emit('leave_analysis', { analysisId });
  };
};
