import { createContext, useEffect, useLayoutEffect, useState } from 'react';

export const ThemeContext = createContext(null);

const STORAGE_KEY = 'convoy_theme';
const DARK_PREFERENCE = '(prefers-color-scheme: dark)';

function readPreference() {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return saved === 'light' || saved === 'dark' ? saved : null;
  } catch {
    return null;
  }
}

function getSystemTheme() {
  return Boolean(typeof window !== 'undefined' && window.matchMedia?.(DARK_PREFERENCE)?.matches);
}

export function ThemeProvider({ children }) {
  const [preference, setPreference] = useState(readPreference);
  const [systemDark, setSystemDark] = useState(getSystemTheme);
  const theme = preference ?? (systemDark ? 'dark' : 'light');

  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const media = window.matchMedia(DARK_PREFERENCE);
    const onChange = () => setSystemDark(media.matches);
    media.addEventListener?.('change', onChange);
    return () => media.removeEventListener?.('change', onChange);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setPreference(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Keep the selected appearance for this session if storage is unavailable.
    }
  };

  return <ThemeContext.Provider value={{ theme, toggleTheme }}>{children}</ThemeContext.Provider>;
}
