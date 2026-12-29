import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useToday } from '@/features/tasks/use-today';
import { momentText, updateText, type ShownReminder, type Update } from '@shared/groups';
import { reminderLink } from '@shared/reminders';
import { useMarkRead, useUpdates } from './api';

/** S15: what happened in my groups, and reminders that appeared. Opening the screen marks everything as read. */
export function UpdatesPage() {
  const list = useUpdates();
  return (
    <div className="grid gap-s5 max-w-[640px]">
      <header className="grid gap-s1">
        <h1 className="text-title">עדכונים</h1>
        <p className="m-0 text-secondary">בקשות ומשימות שהושלמו בקבוצות, ותזכורות שהופיעו. מ-30 הימים האחרונים.</p>
      </header>
      {list.isPending ? (
        <Loading label="טוען עדכונים…" />
      ) : list.isError ? (
        <ErrorNotice onRetry={() => void list.refetch()}>לא הצלחנו לטעון את העדכונים.</ErrorNotice>
      ) : list.data.length === 0 ? (
        <p className="bg-panel border border-divider rounded-lg p-s6 text-center m-0">אין עדכונים.</p>
      ) : (
        <UpdateList updates={list.data} />
      )}
    </div>
  );
}

function UpdateList({ updates }: { updates: Array<Update | ShownReminder> }) {
  const { tz, today } = useToday();
  const { mutate: markRead, isPending } = useMarkRead();
  // What was new when it was first seen here stays marked until the screen closes.
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const unread = updates.filter((u) => !u.read_at && !seen.has(u.id)).map((u) => u.id);
  if (unread.length) setSeen(new Set([...seen, ...unread]));
  const waiting = updates.some((u) => !u.read_at);
  useEffect(() => {
    if (waiting && !isPending) markRead();
    // One request for each batch of new updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, markRead]);
  return (
    <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg" data-testid="updates">
      {updates.map((u) => (
        <li key={u.id} className="border-b border-divider last:border-b-0">
          <Link to={u.kind === 'reminder' ? reminderLink(u.item) : `/groups/${u.group_id}`} state={{ from: '/updates' }} className="grid gap-s1 min-h-touch px-s4 py-s3 no-underline text-text">
            <span className="break-words">
              {seen.has(u.id) && <strong className="rounded-full pastel bg-butter text-ink text-xs px-s2 me-s2">חדש</strong>}
              {u.kind === 'reminder' ? `תזכורת: ״${u.title}״, ${momentText(u.starts_at, tz, today)}` : updateText(u)}
            </span>
            <span className="text-sm text-secondary">
              {u.kind === 'reminder' ? 'הופיעה' : `${u.group_name} ·`} {momentText(u.created_at, tz, today)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
