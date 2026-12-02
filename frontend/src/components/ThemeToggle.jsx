import { useContext } from 'react';
import { Moon, Sun } from 'lucide-react';
import { ThemeContext } from '../context/ThemeContext';

export default function ThemeToggle({ className = 'btn btn-secondary btn-sm', showLabel = false }) {
  const { theme, toggleTheme } = useContext(ThemeContext);
  const isDark = theme === 'dark';
  const Icon = isDark ? Sun : Moon;
  const label = isDark ? 'Light' : 'Dark';
  const action = `Switch to ${label.toLowerCase()} mode`;

  return (
    <button
      type="button"
      className={`appearance-toggle ${className}`}
      onClick={toggleTheme}
      aria-label={action}
      aria-pressed={isDark}
      title={action}
    >
      <Icon size={18} aria-hidden="true" />
      {showLabel && <span>{label}</span>}
    </button>
  );
}
