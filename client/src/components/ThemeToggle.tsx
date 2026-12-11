import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

export type ThemeMode = 'dark' | 'light';

export function applyTheme(mode: ThemeMode) {
  if (mode === 'light') {
    document.body.classList.add('light-mode');
    document.body.classList.remove('oled-mode');
  } else {
    document.body.classList.remove('light-mode');
  }
  localStorage.setItem('interprete_theme', mode);
}

export function getInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  const saved = localStorage.getItem('interprete_theme');
  return saved === 'light' ? 'light' : 'dark';
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const isLight = theme === 'light';

  return (
    <button
      type="button"
      className="theme-pill"
      onClick={() => setTheme(isLight ? 'dark' : 'light')}
      title={isLight ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'}
      aria-label={isLight ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'}
    >
      <span className={`theme-pill-option ${!isLight ? 'active' : ''}`}>
        <Moon size={13} />
      </span>
      <span className={`theme-pill-option ${isLight ? 'active' : ''}`}>
        <Sun size={13} />
      </span>
    </button>
  );
}
