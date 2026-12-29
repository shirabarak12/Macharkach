import { useLocation } from 'react-router-dom';

/** Screens opened from the calendar or from home return there. */
export function useBack(): { to: string; label: string } {
  const state: unknown = useLocation().state;
  const from = typeof state === 'object' && state !== null && 'from' in state ? state.from : null;
  if (from === '/') return { to: '/', label: 'חזרה למסך הבית' };
  if (typeof from === 'string' && from.startsWith('/groups/')) return { to: from, label: 'חזרה לקבוצה' };
  return typeof from === 'string' && from.startsWith('/calendar') ? { to: from, label: 'חזרה ליומן' } : { to: '/tasks', label: 'חזרה למשימות' };
}
