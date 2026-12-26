import { Link } from 'react-router-dom';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useCalendar } from '@/features/calendar/api';
import { dayText, itemPath, whenText } from '@/features/calendar/view';
import { colorClass } from '@/features/categories/category-badge';
import { useCategories } from '@/features/categories/api';
import { useToday } from '@/features/tasks/use-today';
import { cn } from '@/lib/cn';
import { calendarItems, endedToday, shownDay, upcoming } from '@shared/calendar';
import { addDays, utcToZoned } from '@shared/zoned';

const SHOWN = 5;
const DAYS_AHEAD = 6;

/** S03: what comes next today and in the coming week, from the calendar (FR04). */
export function Upcoming() {
  const { tz, today, now } = useToday();
  const calendar = useCalendar(today, addDays(today, DAYS_AHEAD));
  const categories = useCategories();
  const clock = utcToZoned(now.toISOString(), tz);
  const at = `${clock.day}T${clock.time}`;
  const items = calendar.data ? calendarItems(calendar.data, tz) : [];
  const next = upcoming(items, at, SHOWN);
  const ended = endedToday(items, at).length;
  const dayLabel = (day: string) => (day === today ? 'היום' : day === addDays(today, 1) ? 'מחר' : dayText(day));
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
      {calendar.isPending ? (
        <Loading label="טוען את הלו״ז…" />
      ) : calendar.isError ? (
        <ErrorNotice onRetry={() => void calendar.refetch()}>לא הצלחנו לטעון את הלו״ז.</ErrorNotice>
      ) : next.length === 0 ? (
        <p className="m-0 text-secondary">אין אירועים או משימות עם שעה בשבוע הקרוב.</p>
      ) : (
        <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg" data-testid="upcoming">
          {next.map((i) => {
            const category = categories.data?.find((c) => c.id === i.categoryId);
            const path = itemPath(i);
            return (
              <li key={i.key} className="flex items-center gap-s3 min-h-touch px-s4 py-s2 border-b border-divider last:border-b-0">
                <span className={cn('self-stretch w-[6px] rounded-full shrink-0', colorClass(category?.color ?? 'general'))} aria-hidden="true" />
                <span className="w-[96px] shrink-0 grid text-sm text-secondary">
                  <span className="font-bold text-text">{dayLabel(shownDay(i, today))}</span>
                  <span>{whenText(i)}</span>
                </span>
                {path ? (
                  <Link to={path} state={{ from: '/' }} className="min-w-0 no-underline text-text break-words">
                    {i.title}
                  </Link>
                ) : (
                  <span className="min-w-0 break-words">{i.title}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {ended > 0 && (
        <Link to={`/calendar?view=day&day=${today}`} className="w-fit min-h-touch inline-flex items-center text-sm text-secondary underline">
          {ended === 1 ? 'אירוע אחד מהיום כבר הסתיים' : `${ended} אירועים מהיום כבר הסתיימו`}
        </Link>
      )}
    </section>
  );
}
