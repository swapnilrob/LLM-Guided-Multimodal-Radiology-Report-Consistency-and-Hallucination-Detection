import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';

const ThemeContext = createContext(null);

// F24 — text size scales everything that is measured in rem
const FONT_SIZES = { small: '14px', medium: '16px', large: '19px' };
const STORAGE_KEY = 'displayPrefs';
const DEFAULTS = { theme: 'light', fontSize: 'medium', highContrast: false };

const readSaved = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved) return { ...DEFAULTS, ...saved };
    return { ...DEFAULTS, theme: localStorage.getItem('theme') === 'dark' ? 'dark' : 'light' };
  } catch {
    return DEFAULTS;
  }
};

export function ThemeProvider({ children }) {
  const [display, setDisplay] = useState(readSaved);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', display.theme === 'dark');
    root.classList.toggle('high-contrast', display.highContrast);
    root.style.fontSize = FONT_SIZES[display.fontSize] || FONT_SIZES.medium;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(display));
    } catch {
      // storage unavailable — the choice lasts until the page is closed
    }
  }, [display]);

  const updateDisplay = useCallback((changes) => setDisplay((prev) => ({ ...prev, ...changes })), []);

  const value = useMemo(
    () => ({
      display,
      updateDisplay,
      darkMode: display.theme === 'dark',
      toggleDarkMode: () => updateDisplay({ theme: display.theme === 'dark' ? 'light' : 'dark' }),
    }),
    [display, updateDisplay]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used inside a ThemeProvider');
  }
  return context;
}
