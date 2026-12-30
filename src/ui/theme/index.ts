import { useEffect } from 'react';
import type { Settings } from '../../lib/model';
import { usePrefs } from '../../lib/prefs';

export const THEME_LABEL: Record<Settings['theme'], string> = {
  light: 'Light',
  dark: 'Dark',
  system: 'Follow the device',
};
export const DENSITY_LABEL = { comfortable: 'Comfortable', compact: 'Compact' } as const;

export const isDark = (theme: Settings['theme']) => theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);

/** Applies the chosen theme and this device's density to the page. */
export function useTheme(theme: Settings['theme']): void {
  const { density, textSize } = usePrefs();
  useEffect(() => {
    const apply = () => {
      const dark = isDark(theme);
      document.documentElement.classList.toggle('light', !dark);
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0b0c0f' : '#fafaf8');
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener?.('change', apply);
    return () => mq.removeEventListener?.('change', apply);
  }, [theme]);
  useEffect(() => {
    document.documentElement.dataset.density = density;
  }, [density]);
  // Everything is measured in rem, so the whole page grows with its text.
  useEffect(() => {
    document.documentElement.style.fontSize = textSize === 100 ? '' : `${textSize}%`;
  }, [textSize]);
}
