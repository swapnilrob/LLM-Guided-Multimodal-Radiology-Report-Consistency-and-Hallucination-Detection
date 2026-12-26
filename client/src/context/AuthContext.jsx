import { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { refreshAccessToken, registerAuthHandlers, setStoredToken } from '../api/axios';
import { getMe, logoutUser } from '../api/authApi';
import { disconnectSocket } from '../utils/socket';

// 1. Create the context — a "shared box" every component can reach into
const AuthContext = createContext(null);

// 2. The Provider wraps the entire app and holds the auth state
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);   // the logged-in user (or null)
  const [token, setToken] = useState(null); // the JWT access token (or null)
  // true until we know whether a previous session can be restored (H2)
  const [initializing, setInitializing] = useState(true);
  // true after the user pressed "Sign out" — the login page then opens the
  // dashboard next time instead of returning to the page they left
  const [signedOutByUser, setSignedOutByUser] = useState(false);
  const started = useRef(false);
  const userFromRefresh = useRef(null);

  const clearAuth = useCallback(() => {
    setUser(null);
    setToken(null);
    setStoredToken(null);
    disconnectSocket();
  }, []);

  // Let the axios interceptor update React state after a refresh / failure
  useEffect(() => {
    registerAuthHandlers({
      tokenRefreshed: (newToken, refreshedUser) => {
        setToken(newToken);
        if (refreshedUser) {
          userFromRefresh.current = refreshedUser;
          setUser(refreshedUser);
        }
      },
      authLost: clearAuth,
    });
  }, [clearAuth]);

  // H2 — on app load, use the httpOnly refresh cookie to restore the session,
  // so a page refresh no longer logs the user out.
  useEffect(() => {
    if (started.current) return; // React StrictMode runs effects twice in dev
    started.current = true;

    (async () => {
      try {
        // The refresh response includes the user; tokenRefreshed (above)
        // stores both. Fall back to /auth/me if the user is missing.
        await refreshAccessToken();
        if (!userFromRefresh.current) {
          const data = await getMe();
          setUser(data.user);
        }
      } catch {
        clearAuth();
      } finally {
        setInitializing(false);
      }
    })();
  }, [clearAuth]);

  // Called after a successful login, 2FA verification or registration
  const login = useCallback((userData, accessToken) => {
    setSignedOutByUser(false);
    setStoredToken(accessToken);
    setUser(userData);
    setToken(accessToken);
  }, []);

  // Signs out this device: revokes the session on the server, then clears state.
  // Pass { skipServer: true } when the server session is already gone.
  const logout = useCallback(
    async ({ skipServer = false } = {}) => {
      setSignedOutByUser(true);
      if (!skipServer) {
        try {
          await logoutUser();
        } catch {
          // already signed out on the server — continue
        }
      }
      clearAuth();
    },
    [clearAuth]
  );

  // Merge changes into the user object (e.g. after enabling 2FA)
  const updateUser = useCallback((changes) => {
    setUser((prev) => (prev ? { ...prev, ...changes } : prev));
  }, []);

  // Reload the user from the server
  const refreshUser = useCallback(async () => {
    const data = await getMe();
    setUser(data.user);
    return data.user;
  }, []);

  // isAuthenticated is true when we have both a user and a token
  const isAuthenticated = !!user && !!token;

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated,
        initializing,
        signedOutByUser,
        login,
        logout,
        updateUser,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// 3. Custom hook — any component can call useAuth()
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return context;
}
