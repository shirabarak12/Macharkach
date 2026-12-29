import { lazy, Suspense, useMemo } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Copy, Plus } from 'lucide-react';
import { Button, buttonClasses } from '@/components/ui/button';
import { ErrorNotice, InfoNotice, Loading } from '@/components/ui/status';
import { useTaskList } from '@/features/tasks/api';
import { useToday } from '@/features/tasks/use-today';
import { useSay } from '@/features/profile/use-say';
import { GoogleState } from '@/features/google/google-state';
import { calendarItems, conflicts, type CalendarItem } from '@shared/calendar';
import { isValidDay } from '@shared/zoned';
import { useAvailability, useCalendar } from './api';
import { dayText, itemPath, periodTitle, rangeOf, step, VIEWS, whenText, type View } from './view';

const CalendarGrid = lazy(() => import('./calendar-grid'));
const SHOWN_CONFLICTS = 8;

/** S06: day, week and month. The view and the day are in the address, so "back" returns to the same place. */
export function CalendarPage() {
  const { tz, today } = useToday();
  const [params, setParams] = useSearchParams();
  const say = useSay();
  const chosen = VIEWS.find((v) => v.id === params.get('view'))?.id;
  const view: View = chosen ?? (window.matchMedia('(min-width: 768px)').matches ? 'week' : 'day');
  const day = isValidDay(params.get('day') ?? '') ? (params.get('day') ?? today) : today;
  const go = (next: { view?: View; day?: string }) => setParams({ view: next.view ?? view, day: next.day ?? day }, { replace: true });

  const names = VIEWS.find((v) => v.id === view);
  const { from, to } = rangeOf(view, day);
  const calendar = useCalendar(from, to);
  const availability = useAvailability();
  const data = calendar.data;
  const items = useMemo(() => (data ? calendarItems(data, tz) : []), [data, tz]);
  const clashes = useMemo(() => conflicts(items).filter(([a, b]) => a.end.slice(0, 10) >= today && b.end.slice(0, 10) >= today), [items, today]);
  const noHours = availability.data && !availability.data.some((r) => r.kind === 'available');

  return (
    <div className="grid gap-s4 min-w-0">
      <header className="flex flex-wrap items-center justify-between gap-s3">
        <h1 className="text-title">יומן</h1>
        <div className="flex flex-wrap gap-s2">
          <Link to={`/calendar/duplicate?day=${day}`} className={buttonClasses('outline')}>
            <Copy className="size-5" aria-hidden={true} />
            שכפול יום
          </Link>
          <Link to={`/calendar/new?day=${day < today ? today : day}`} state={{ from: `/calendar?view=${view}&day=${day}` }} className={buttonClasses('primary')}>
            <Plus className="size-5" aria-hidden={true} />
            אירוע חדש
          </Link>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-s2">
        <div role="group" aria-label="תצוגה" className="flex gap-s1">
          {VIEWS.map((v) => (
            <Button key={v.id} variant={v.id === view ? 'secondary' : 'outline'} aria-pressed={v.id === view} onClick={() => go({ view: v.id })}>
              {v.label}
            </Button>
          ))}
        </div>
        <div className="flex gap-s1">
          <Button variant="ghost" aria-label={names?.before} onClick={() => go({ day: step(view, day, -1) })}>
            <ChevronRight className="size-5" aria-hidden={true} />
          </Button>
          <Button variant="outline" onClick={() => go({ day: today })}>
            היום
          </Button>
          <Button variant="ghost" aria-label={names?.after} onClick={() => go({ day: step(view, day, 1) })}>
            <ChevronLeft className="size-5" aria-hidden={true} />
          </Button>
        </div>
        <h2 className="text-card" aria-live="polite">
          {periodTitle(view, day)}
        </h2>
      </div>

      {noHours && (
        <InfoNotice>
          {say({ one: 'עוד לא הגדרת שעות זמינות.', plural: 'עוד לא הגדרתם שעות זמינות.' })}{' '}
          <Link to="/settings/availability" className="underline">בחירת שעות והפסקות</Link>
        </InfoNotice>
      )}

      <GoogleState />

      {calendar.isError ? (
        <ErrorNotice onRetry={() => void calendar.refetch()}>לא הצלחנו לטעון את היומן.</ErrorNotice>
      ) : (
        <Suspense fallback={<Loading label="טוען את היומן…" />}>
          <CalendarGrid
            view={view}
            day={day}
            data={data}
            items={items}
            clashing={clashes}
            hours={availability.data ?? []}
            onDay={(d) => go({ view: 'day', day: d })}
            from={`/calendar?view=${view}&day=${day}`}
          >
            <WaitingTasks today={today} />
          </CalendarGrid>
        </Suspense>
      )}
      {calendar.isPending && <Loading label="טוען את היומן…" />}

      {clashes.length > 0 && (
        <section aria-labelledby="clashes-title" className="grid gap-s2">
          <h2 id="clashes-title" className="text-sub">
            באותה שעה
          </h2>
          <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg" data-testid="clashes">
            {clashes.slice(0, SHOWN_CONFLICTS).map(([a, b]) => (
              <li key={`${a.key} ${b.key}`} className="px-s4 py-s3 border-b border-divider last:border-b-0">
                <span className="font-bold">{dayText(b.start.slice(0, 10))}:</span> <ItemLink item={a} from={`/calendar?view=${view}&day=${day}`} /> וגם{' '}
                <ItemLink item={b} from={`/calendar?view=${view}&day=${day}`} />
              </li>
            ))}
            {clashes.length > SHOWN_CONFLICTS && <li className="px-s4 py-s3 text-secondary">ועוד {clashes.length - SHOWN_CONFLICTS} בתקופה הזאת</li>}
          </ul>
        </section>
      )}
    </div>
  );
}

function ItemLink({ item, from }: { item: CalendarItem; from: string }) {
  const path = itemPath(item);
  const text = `${item.title} (${whenText(item)})`;
  return path ? (
    <Link to={path} state={{ from }} className="underline">
      {text}
    </Link>
  ) : (
    <span>{text}</span>
  );
}

/** Open tasks without a day. They can be dragged into the calendar, or opened to choose a day and an hour. */
function WaitingTasks({ today }: { today: string }) {
  const { search } = useLocation();
  const navigate = useNavigate();
  const list = useTaskList({ query: '', categoryId: null, status: 'open', date: null, deleted: false, today, pageSize: 100 });
  const waiting = (list.data?.pages.flat() ?? []).filter((t) => !t.scheduled_date && !t.scheduled_start);
  if (!waiting.length) return null;
  return (
    <section aria-labelledby="waiting-title" className="grid gap-s2">
      <h2 id="waiting-title" className="text-card">
        עוד בלי זמן
      </h2>
      <p className="m-0 text-sm text-secondary">אפשר לגרור משימה ליומן, או ללחוץ עליה ולבחור יום ושעה.</p>
      <ul className="list-none m-0 p-0 flex flex-wrap gap-s2 max-h-[156px] overflow-y-auto" data-testid="waiting">
        {waiting.map((t) => (
          <li key={t.id} className="min-w-0 max-w-full">
            <button
              type="button"
              data-task-id={t.id}
              data-title={t.title}
              className="min-h-touch max-w-full px-s3 rounded-md border border-control-border bg-panel text-text cursor-grab truncate"
              onClick={() => navigate(`/tasks/${t.id}`, { state: { from: `/calendar${search}` } })}
            >
              {t.title}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
