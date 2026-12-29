import { Link, NavLink, Outlet } from 'react-router-dom';
import { CalendarDays, House, ListChecks, Settings, Users } from 'lucide-react';
import type { ComponentType } from 'react';
import { cn } from '@/lib/cn';
import { useUnread } from '@/features/updates/api';
import { useLive } from '@/features/updates/use-live';
import { useGoogleUpdates } from '@/features/google/api';
import { ReminderBanner } from '@/features/reminders/reminder-banner';
import { OfflineBanner } from '@/pwa/offline-banner';

// Only screens that exist are in the navigation (no dead buttons, PRD 1.4).
type NavItem = { to: string; label: string; icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>; end?: boolean };
const NAV: NavItem[] = [
  { to: '/', label: 'בית', icon: House, end: true },
  { to: '/tasks', label: 'משימות', icon: ListChecks },
  { to: '/calendar', label: 'יומן', icon: CalendarDays },
  { to: '/groups', label: 'קבוצות', icon: Users },
  { to: '/settings', label: 'הגדרות', icon: Settings },
];

function NavItems({ variant }: { variant: 'bottom' | 'side' }) {
  const unread = useUnread();
  return (
    <ul className={cn('list-none m-0 p-0', variant === 'bottom' ? 'flex justify-around gap-s1' : 'grid gap-s2')}>
      {NAV.map(({ to, label, icon: Icon, end }) => (
        <li key={to}>
          <NavLink
            to={to}
            end={end ?? false}
            className={cn(
              'group no-underline text-text',
              variant === 'bottom'
                ? 'grid justify-items-center gap-s1 text-xs min-w-touch'
                : 'flex items-center gap-s3 rounded-md pe-s3',
            )}
          >
            {({ isActive }) => (
              <>
                <span
                  className={cn(
                    'relative grid place-items-center size-touch rounded-full',
                    isActive && 'bg-lavender text-ink',
                  )}
                >
                  <Icon className="size-6" aria-hidden={true} />
                  {to === '/groups' && unread > 0 && (
                    <span aria-hidden="true" className="absolute top-0 end-0 min-w-5 px-s1 rounded-full inverse text-xs text-center">
                      {unread}
                    </span>
                  )}
                </span>
                <span className={cn(isActive && 'font-bold')}>
                  {label}
                  {to === '/groups' && unread > 0 && <span className="sr-only"> ({unread === 1 ? 'עדכון חדש' : `${unread} עדכונים חדשים`})</span>}
                </span>
              </>
            )}
          </NavLink>
        </li>
      ))}
    </ul>
  );
}

export function AppLayout() {
  useLive();
  useGoogleUpdates();
  return (
    <div className="min-h-dvh md:flex">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-s2 focus:start-s2 bg-panel p-s2 rounded-md z-50"
      >
        דילוג לתוכן
      </a>
      {/* Desktop: side navigation */}
      <nav
        aria-label="ניווט ראשי"
        className="hidden md:flex md:flex-col md:gap-s6 md:w-[220px] md:shrink-0 md:p-s4 md:border-e md:border-divider md:bg-panel md:min-h-dvh md:sticky md:top-0"
      >
        <Link to="/" aria-label="מחרכך, לעמוד הראשי" className="block w-fit mx-auto rounded-md">
          <img src="/logo.png" alt="" className="brand-logo" style={{ maxWidth: 140 }} />
        </Link>
        <NavItems variant="side" />
      </nav>
      <div className="flex-1 min-w-0 pb-[88px] md:pb-0">
        <OfflineBanner />
        <ReminderBanner />
        <main id="main" tabIndex={-1} className="max-w-[var(--page)] mx-auto p-s4 md:p-s6 outline-none">
          <Outlet />
        </main>
      </div>
      {/* Mobile: bottom navigation */}
      <nav
        aria-label="ניווט ראשי"
        className="md:hidden fixed bottom-0 inset-x-0 bg-panel border-t border-divider px-s2 pt-s2 pb-[max(var(--s2),env(safe-area-inset-bottom))] z-40"
      >
        <NavItems variant="bottom" />
      </nav>
    </div>
  );
}
