import { useEffect } from 'react';
import { useAuth } from './auth-context';
import { useProfile } from '@/features/profile/api';
import { applyTheme, onDeviceThemeChange, rememberTheme } from '@/lib/theme';

/** Keeps the page colours equal to the signed-in user's choice; signed out is always light. */
export function ThemeSync() {
  const { session, loading } = useAuth();
  const theme = useProfile().data?.preferences.theme;
  useEffect(() => {
    if (loading) return;
    if (!session) {
      applyTheme('light');
      return;
    }
    if (!theme) return;
    applyTheme(theme);
    rememberTheme(theme);
    if (theme === 'system') return onDeviceThemeChange(() => applyTheme('system'));
  }, [session, loading, theme]);
  return null;
}
