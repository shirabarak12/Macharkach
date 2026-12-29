import { Link } from 'react-router-dom';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { useCalendar, useEventMutations } from '@/features/calendar/api';
import { dayText, itemPath, whenText } from '@/features/calendar/view';
import { GoogleMark } from '@/features/calendar/google-mark';
import { colorClass } from '@/features/categories/category-badge';
import { useCategories } from '@/features/categories/api';
import { useToday } from '@/features/tasks/use-today';
import { GoogleState } from '@/features/google/google-state';
import { cn } from '@/lib/cn';
import { calendarItems, eventFormToFields, eventToForm, pastToday, shownDay, upcoming, type CalendarItem } from '@shared/calendar';
import { TASK_ERROR_TEXT, classifyTaskError } from '@shared/tasks';
import { addDays, utcToZoned } from '@shared/zoned';

const SHOWN = 5;
const DAYS_AHEAD = 6;

/** S03: what comes next today and in the coming week, from the calendar (FR04). Events can be marked as ones that took place. */
export function Upcoming() {
  const { tz, today, now } = useToday();
  const calendar = useCalendar(today, addDays(today, DAYS_AHEAD));
  const events = useEventMutations();
  const toast = useToast();
  const clock = utcToZoned(now.toISOString(), tz);
  const at = `${clock.day}T${clock.time}`;
  const items = calendar.data ? calendarItems(calendar.data, tz) : [];
  const next = upcoming(items, at, SHOWN);
  const past = pastToday(items, at);

  const mark = (item: CalendarItem, happened: boolean) => {
    const event = calendar.data?.events.find((e) => `event:${e.id}` === item.key);
    if (!event) return;
    events.save.mutate(
      { id: event.id, fields: eventFormToFields({ ...eventToForm(event, tz), happened }, tz), expectedVersion: event.version },
      {
        onError: (e) => {
          toast.show({ text: classifyTaskError(e) === 'conflict' ? 'האירוע השתנה בינתיים. אפשר לסמן שוב.' : TASK_ERROR_TEXT[classifyTaskError(e)] });
          void calendar.refetch();
        },
      },
    );
  };
  const row = (item: CalendarItem) => <Row key={item.key} item={item} today={today} busy={events.save.isPending} onMark={(happened) => mark(item, happened)} />;

  return (
    <section aria-labelledby="upcoming-title" className="grid gap-s2">
      <div className="flex items-center justify-between gap-s2">
        <h2 id="upcoming-title" className="text-sub">
          הלו״ז הקרוב
        </h2>
        <Link to="/calendar" className="min-h-touch inline-flex items-center">
          ליומן
        </Link>
      </div>
      <GoogleState onlyProblems />
      {calendar.isPending ? (
        <Loading label="טוען את הלו״ז…" />
      ) : calendar.isError ? (
        <ErrorNotice onRetry={() => void calendar.refetch()}>לא הצלחנו לטעון את הלו״ז.</ErrorNotice>
      ) : next.length === 0 ? (
        <p className="m-0 text-secondary">אין אירועים או משימות עם שעה בשבוע הקרוב.</p>
      ) : (
        <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg" data-testid="upcoming">
          {next.map(row)}
        </ul>
      )}
      {past.length > 0 && (
        <>
          <h3 className="text-card mt-s2">היו היום</h3>
          <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg" data-testid="past-today">
            {past.map(row)}
          </ul>
        </>
      )}
    </section>
  );
}

type RowProps = { item: CalendarItem; today: string; busy: boolean; onMark: (happened: boolean) => void };

/** Tasks are completed in the list of today's tasks below, so only events have a mark here. */
function Row({ item, today, busy, onMark }: RowProps) {
  const color = useCategories().data?.find((c) => c.id === item.categoryId)?.color ?? 'general';
  const path = itemPath(item);
  const day = shownDay(item, today);
  const dayLabel = day === today ? 'היום' : day === addDays(today, 1) ? 'מחר' : dayText(day);
  return (
    <li className="flex items-center gap-s3 min-h-touch px-s3 py-s2 border-b border-divider last:border-b-0">
      <span className={cn('self-stretch w-[6px] rounded-full shrink-0', colorClass(color))} aria-hidden="true" />
      <span className="w-[96px] shrink-0 grid text-sm text-secondary">
        <span className="font-bold text-text">{dayLabel}</span>
        <span>{whenText(item)}</span>
      </span>
      {path ? (
        <Link to={path} state={{ from: '/' }} className={cn('flex-1 min-w-0 break-words', item.done ? 'line-through text-secondary' : 'no-underline text-text')}>
          {item.title}
        </Link>
      ) : (
        <span className="flex-1 min-w-0 break-words">{item.title}</span>
      )}
      {item.kind === 'google' && <GoogleMark />}
      {item.kind === 'event' && (
        <label className="inline-flex items-center gap-s2 min-h-touch shrink-0 text-sm">
          <input type="checkbox" checked={item.done} disabled={busy} onChange={(e) => onMark(e.target.checked)} aria-label={`קרה: ${item.title}`} />
          קרה
        </label>
      )}
    </li>
  );
}
