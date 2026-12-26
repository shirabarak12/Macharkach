import { Link } from 'react-router-dom';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useCalendar } from '@/features/calendar/api';
import { itemPath, whenText } from '@/features/calendar/view';
import { colorClass } from '@/features/categories/category-badge';
import { useCategories } from '@/features/categories/api';
import { useToday } from '@/features/tasks/use-today';
import { cn } from '@/lib/cn';
import { calendarItems, upcoming } from '@shared/calendar';
import { utcToZoned } from '@shared/zoned';

const SHOWN = 3;

/** S03: what comes next today, from the calendar (FR04). */
export function Upcoming() {
  const { tz, today, now } = useToday();
  const calendar = useCalendar(today, today);
  const categories = useCategories();
  const clock = utcToZoned(now.toISOString(), tz);
  const next = calendar.data ? upcoming(calendarItems(calendar.data, tz), `${clock.day}T${clock.time}`, SHOWN) : [];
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
        <p className="m-0 text-secondary">אין עוד דברים עם שעה להיום.</p>
      ) : (
        <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg" data-testid="upcoming">
          {next.map((i) => {
            const category = categories.data?.find((c) => c.id === i.categoryId);
            const path = itemPath(i);
            return (
              <li key={i.key} className="flex items-center gap-s3 min-h-touch px-s4 py-s2 border-b border-divider last:border-b-0">
                <span className={cn('self-stretch w-[6px] rounded-full shrink-0', colorClass(category?.color ?? 'general'))} aria-hidden="true" />
                <span className="w-[96px] shrink-0 text-sm text-secondary">{whenText(i)}</span>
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
    </section>
  );
}
