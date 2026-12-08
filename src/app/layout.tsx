import { NavLink, Outlet } from 'react-router-dom';
import { House, ListChecks, Settings } from 'lucide-react';
import type { ComponentType } from 'react';
import { cn } from '@/lib/cn';
import { OfflineBanner } from '@/pwa/offline-banner';
import { useRecurrenceCatchUp } from '@/features/tasks/api';

// Only screens that exist are in the navigation (no dead buttons, PRD 1.4).
// Calendar and shared lists join here in later milestones.
type NavItem = { to: string; label: string; icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>; end?: boolean };
const NAV: NavItem[] = [
  { to: '/', label: 'בית', icon: House, end: true },
  { to: '/tasks', label: 'משימות', icon: ListChecks },
  { to: '/settings', label: 'הגדרות', icon: Settings },
];

function NavItems({ variant }: { variant: 'bottom' | 'side' }) {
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
                    'grid place-items-center size-touch rounded-full',
                    isActive && 'bg-lavender text-ink',
                  )}
                >
                  <Icon className="size-6" aria-hidden={true} />
                </span>
                <span className={cn(isActive && 'font-bold')}>{label}</span>
              </>
            )}
          </NavLink>
        </li>
      ))}
    </ul>
  );
}

export function AppLayout() {
  // Occurrences of recurring tasks that came due since the last visit (no server cron needed).
  useRecurrenceCatchUp();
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
        <img src="/logo.png" alt="מחרכך – פחות לדחות. יותר לחיות." className="brand-logo" style={{ maxWidth: 140 }} />
        <NavItems variant="side" />
      </nav>
      <div className="flex-1 min-w-0 pb-[88px] md:pb-0">
        <OfflineBanner />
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
