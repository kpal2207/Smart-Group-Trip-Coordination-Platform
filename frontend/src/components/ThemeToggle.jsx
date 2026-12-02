import { useContext } from 'react';
import { Moon, Sun } from 'lucide-react';
import { ThemeContext } from '../context/ThemeContext';

export default function ThemeToggle({ showLabel = false }) {
  const { theme, toggleTheme } = useContext(ThemeContext);
  const isDark = theme === 'dark';
  const label = isDark ? 'Light' : 'Dark';
  const action = `Switch to ${label.toLowerCase()} mode`;
  const Icon = isDark ? Sun : Moon;

  return (
    <button
      type="button"
      className="appearance-toggle btn btn-secondary btn-sm"
      onClick={toggleTheme}
      aria-label={action}
      aria-pressed={isDark}
      title={action}
    >
      <Icon size={17} aria-hidden="true" />
      {showLabel && <span>{label}</span>}
    </button>
  );
}
