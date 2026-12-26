import axios from 'axios';

// REACT_APP_API_URL may be given with or without the trailing /api
// (.env.example uses http://localhost:5000), so both forms work.
const RAW_API_URL = (process.env.REACT_APP_API_URL || 'http://localhost:5000').replace(/\/+$/, '');
export const API_BASE_URL = RAW_API_URL.endsWith('/api') ? RAW_API_URL : `${RAW_API_URL}/api`;

// Create a reusable Axios instance with the backend URL pre-configured.
// withCredentials sends the httpOnly refresh-token cookie to /api/auth/*.
const API = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
});

const TOKEN_KEY = 'accessToken';

export const getStoredToken = () => {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
};

export const setStoredToken = (token) => {
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // storage unavailable (private mode) — the in-memory token still works
  }
};

// AuthContext registers callbacks so this module can update React state
let onTokenRefreshed = () => {};
let onAuthLost = () => {};
export const registerAuthHandlers = ({ tokenRefreshed, authLost }) => {
  onTokenRefreshed = tokenRefreshed || (() => {});
  onAuthLost = authLost || (() => {});
};

// Automatically attach the latest JWT access token to every request
API.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// --- H2: refresh the access token once when it expires ---
// A single shared promise, so many requests failing at the same time cause
// only one call to /auth/refresh.
let refreshPromise = null;

export const refreshAccessToken = () => {
  if (!refreshPromise) {
    refreshPromise = axios
      .post(`${API_BASE_URL}/auth/refresh`, {}, { withCredentials: true })
      .then((res) => {
        const { accessToken, user } = res.data;
        setStoredToken(accessToken);
        onTokenRefreshed(accessToken, user);
        return accessToken;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
};

// Requests that must never trigger a refresh-and-retry
const NO_RETRY_PATHS = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/verify-2fa', '/auth/logout'];

API.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    const status = error.response?.status;
    const url = original?.url || '';

    if (
      status === 401 &&
      original &&
      !original._retried &&
      !NO_RETRY_PATHS.some((p) => url.includes(p))
    ) {
      original._retried = true;
      try {
        const newToken = await refreshAccessToken();
        original.headers = original.headers || {};
        original.headers.Authorization = `Bearer ${newToken}`;
        return API(original);
      } catch (refreshError) {
        const refreshStatus = refreshError.response?.status;
        // Only sign out when the server says the session is really over
        // (not on a network error or a 429 rate limit)
        if (refreshStatus === 401 || refreshStatus === 403) {
          setStoredToken(null);
          onAuthLost();
        }
        return Promise.reject(error);
      }
    }

    return Promise.reject(error);
  }
);

export default API;
