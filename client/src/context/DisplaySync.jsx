import { useEffect, useRef } from 'react';
import { useAuth } from './AuthContext';
import { useTheme } from './ThemeContext';
import { updatePreferences } from '../api/preferencesApi';

/**
 * F24 — keeps the display settings with the account: loads them after sign-in
 * and saves every change, so they are the same on other devices.
 */
export default function DisplaySync() {
  const { user } = useAuth();
  const { display, updateDisplay } = useTheme();
  const userId = user?._id;
  const saved = useRef(null); // what the server has, as text

  const userPrefs = useRef(null);
  userPrefs.current = user?.displayPrefs;

  useEffect(() => {
    saved.current = null;
    if (!userId || !userPrefs.current) return;
    saved.current = JSON.stringify(userPrefs.current);
    updateDisplay(userPrefs.current);
  }, [userId, updateDisplay]);

  useEffect(() => {
    const { theme, fontSize, highContrast } = display;
    const text = JSON.stringify({ theme, fontSize, highContrast });
    if (!saved.current || text === saved.current) return undefined;
    const timer = setTimeout(() => {
      saved.current = text;
      updatePreferences({ display }).catch(() => {});
    }, 600);
    return () => clearTimeout(timer);
  }, [display]);

  return null;
}
