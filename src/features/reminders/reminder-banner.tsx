import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useAuth } from '@/app/auth-context';
import { buttonClasses } from '@/components/ui/button';
import { useProfile } from '@/features/profile/api';
import { api } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import { dueReminders, minutesLeftText, reminderLink, type Reminder } from '@shared/reminders';

const TICK_MS = 5_000;
/** Changes in this tab arrive at once. This is for changes from another device. */
const REFETCH_MS = 10 * 60_000;

const keyOf = (r: Reminder) => `${r.kind}:${r.id}:${r.starts_at}`;

/** FR11: 15 minutes before, while the app is on the screen. The server decides which tab shows it, so it appears once. */
export function ReminderBanner() {
  const qc = useQueryClient();
  const userId = useAuth().session?.user.id ?? '';
  const enabled = useProfile().data?.preferences.reminders_enabled ?? false;
  const { data } = useQuery({
    queryKey: queryKeys.reminders(userId),
    enabled: Boolean(userId) && enabled,
    refetchInterval: REFETCH_MS,
    queryFn: async () => {
      const r = await api<{ now: string; items: Reminder[] }>('GET', '/reminders');
      return { items: r.items, clock: Date.parse(r.now) - Date.now() }; // the server's clock counts
    },
  });
  const [mine, setMine] = useState<ReadonlySet<string>>(new Set());
  const [now, setNow] = useState(() => Date.now());
  const asked = useRef(new Set<string>());

  useEffect(() => {
    if (!data || !enabled) return;
    const tick = () => {
      const at = Date.now() + data.clock;
      setNow(at);
      if (document.hidden) return; // nobody would see it
      for (const r of dueReminders(data.items, at)) {
        const key = keyOf(r);
        if (asked.current.has(key)) continue;
        asked.current.add(key);
        api<{ show: boolean }>('POST', '/reminders/claim', { kind: r.kind, id: r.id }).then(
          ({ show }) => {
            if (show) setMine((m) => new Set(m).add(key));
            void qc.invalidateQueries({ queryKey: queryKeys.updates(userId) });
          },
          () => asked.current.delete(key), // no connection: the next tick tries again
        );
      }
    };
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, TICK_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [data, enabled, qc, userId]);

  const close = (key: string) => setMine((m) => new Set([...m].filter((k) => k !== key)));
  // Moved, completed or deleted: it is not in the list with this hour any more, and the reminder goes too.
  const items = enabled ? (data?.items.filter((r) => mine.has(keyOf(r))) ?? []) : [];
  return (
    <div role="status" className="sticky top-0 z-30 grid" data-testid="reminders">
      {items.map((r) => (
        <div key={keyOf(r)} className="pastel bg-butter text-ink border-b border-ink flex flex-wrap items-center gap-s2 px-s4 py-s2">
          <Bell className="size-5 shrink-0" aria-hidden={true} />
          <p className="m-0 flex-1 min-w-[180px] break-words">
            <strong>{minutesLeftText(r.starts_at, now)}:</strong> {r.title}
          </p>
          <Link to={reminderLink(r)} state={{ from: '/' }} onClick={() => close(keyOf(r))} aria-label={`פתיחה: ${r.title}`} className={buttonClasses('primary')}>
            פתיחה
          </Link>
          <button
            type="button"
            onClick={() => close(keyOf(r))}
            aria-label={`סגירת התזכורת: ${r.title}`}
            className="min-h-touch min-w-touch bg-transparent border-0 text-inherit cursor-pointer"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
