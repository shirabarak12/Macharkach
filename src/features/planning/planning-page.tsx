import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronRight, Sparkles } from 'lucide-react';
import { Button, buttonClasses } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { TextField } from '@/components/ui/field';
import { ErrorNotice, InfoNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { useAvailability, useCalendar } from '@/features/calendar/api';
import { dayText } from '@/features/calendar/view';
import { useCategories } from '@/features/categories/api';
import { CategoryBadge } from '@/features/categories/category-badge';
import { useMoods } from '@/features/mood/api';
import { useToday } from '@/features/tasks/use-today';
import { useUnsaved } from '@/features/tasks/use-unsaved';
import { cn } from '@/lib/cn';
import { ApiError } from '@/lib/api';
import type { Task } from '@/lib/types';
import { addMinutes, calendarItems, type AvailabilityRow, type CalendarData } from '@shared/calendar';
import { moodText } from '@shared/mood';
import { dayWindows, durationText, planErrorText, planProblems, type Plan, type PlanItem, type Window } from '@shared/planning';
import { isValidDay, isValidTime, utcToZoned } from '@shared/zoned';
import { usePlan, usePlanMutations } from './api';

/** S08: a proposed order for a day. Nothing changes until it is approved, and every item can be edited or left out. */
export function PlanningPage() {
  const { today } = useToday();
  const [params, setParams] = useSearchParams();
  const wanted = params.get('day') ?? '';
  const day = isValidDay(wanted) && wanted >= today ? wanted : today;
  return (
    <div className="grid gap-s5 max-w-[640px]">
      <Link to="/" className="inline-flex items-center gap-s1 min-h-touch no-underline text-text font-bold w-fit">
        <ChevronRight className="size-5" aria-hidden={true} />
        חזרה למסך הבית
      </Link>
      <h1 className="text-title">תכנון היום</h1>
      <div className="max-w-[240px]">
        <TextField label="לאיזה יום" type="date" min={today} value={day} onChange={(e) => isValidDay(e.target.value) && setParams({ day: e.target.value }, { replace: true })} />
      </div>
      <PlanDay key={day} day={day} />
    </div>
  );
}

function PlanDay({ day }: { day: string }) {
  const { tz, today } = useToday();
  const availability = useAvailability();
  const calendar = useCalendar(day, day);
  const plan = usePlan(day);
  const moods = useMoods();
  const m = usePlanMutations(day);
  const [hours, setHours] = useState<Window>({ start: '09:00', end: '17:00' });
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const failed = [availability, calendar, plan].find((q) => q.isError);
  if (failed) return <ErrorNotice onRetry={() => void failed.refetch()}>לא הצלחנו לטעון את התכנון.</ErrorNotice>;
  if (!availability.data || !calendar.data || !plan.data) return <Loading />;

  const report = day === today ? moods.data?.find((r) => r.local_day === today) : undefined;
  const noHours = dayWindows(availability.data, day, null).length === 0;
  const current = plan.data.plan;
  const ask = async () => {
    setError(null);
    if (noHours && !(isValidTime(hours.start) && isValidTime(hours.end) && hours.start < hours.end)) return setError('יש לבחור שעת התחלה, ושעת סיום אחריה.');
    const controller = new AbortController();
    abort.current = controller;
    try {
      await m.ask.mutateAsync({ window: noHours ? hours : null, signal: controller.signal });
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'cancelled')) setError('לא הצלחנו להכין הצעה. אפשר לנסות שוב.');
    }
  };
  const changed = current && (current.payload.feeling.mood !== (report?.mood ?? null) || current.payload.feeling.load !== (report?.load ?? null));

  return (
    <>
      {day === today && (
        <div className="flex flex-wrap items-center justify-between gap-s2 bg-panel border border-divider rounded-lg p-s4">
          <p className="m-0">{report ? moodText(report) : 'אפשר לדווח על מצב הרוח והעומס, וההצעה תתאים את עצמה.'}</p>
          <Link to="/mood" className={buttonClasses('outline')}>
            {report ? 'עדכון' : 'דיווח'}
          </Link>
        </div>
      )}
      {noHours && (
        <fieldset className="grid gap-s3 bg-panel border border-divider rounded-lg p-s4 m-0 min-w-0">
          <legend className="font-bold px-s1">באילו שעות לתכנן?</legend>
          <p className="m-0 text-sm text-secondary">
            עוד לא נבחרו שעות זמינות ליום הזה. השעות כאן הן רק להצעה הזאת, ואפשר <Link to="/settings/availability">לקבוע שעות קבועות בהגדרות</Link>.
          </p>
          <div className="grid grid-cols-2 gap-s3">
            <TextField label="משעה" type="time" value={hours.start} onChange={(e) => setHours({ ...hours, start: e.target.value })} />
            <TextField label="עד שעה" type="time" value={hours.end} onChange={(e) => setHours({ ...hours, end: e.target.value })} />
          </div>
        </fieldset>
      )}
      {error && <ErrorNotice>{error}</ErrorNotice>}
      {current && !m.ask.isPending && current.expired && <InfoNotice>ההצעה כבר לא עדכנית, כי עברה יותר מחצי שעה. אפשר לבקש הצעה חדשה.</InfoNotice>}
      {current && !m.ask.isPending && !current.expired && changed && <InfoNotice>הדיווח השתנה מאז ההצעה. אפשר לבקש הצעה חדשה שמתאימה לו.</InfoNotice>}
      {m.ask.isPending ? (
        <div className="grid justify-items-center gap-s2">
          <Loading label="מכינים הצעה לסדר היום…" />
          <Button onClick={() => abort.current?.abort()}>ביטול</Button>
        </div>
      ) : (
        <>
          <Button variant={current && !current.expired && !changed ? 'outline' : 'primary'} className="w-fit" onClick={() => void ask()}>
            <Sparkles className="size-5" aria-hidden={true} />
            {current ? 'הצעה חדשה' : 'הצעה לסדר היום'}
          </Button>
          {current && !current.expired && (
            <Review key={current.id} plan={current} tasks={plan.data.tasks} calendar={calendar.data} availability={availability.data} tz={tz} />
          )}
        </>
      )}
    </>
  );
}

type Row = PlanItem & { chosen: boolean; editing: boolean };
type ReviewProps = { plan: Plan; tasks: Task[]; calendar: CalendarData<Task>; availability: AvailabilityRow[]; tz: string };

function Review({ plan, tasks, calendar, availability, tz }: ReviewProps) {
  const { now } = useToday();
  const categories = useCategories();
  const navigate = useNavigate();
  const toast = useToast();
  const m = usePlanMutations(plan.target_day);
  const { payload, target_day: day } = plan;
  const [rows, setRows] = useState<Row[]>(() => payload.items.map((i) => ({ ...i, chosen: true, editing: false })));
  const [edited, setEdited] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const update = (taskId: string, change: Partial<Row>) => setRows((all) => all.map((r) => (r.taskId === taskId ? { ...r, ...change } : r)));
  const edit = (taskId: string, change: Partial<Row>) => {
    setEdited(true);
    update(taskId, { ...change });
  };

  const byId = new Map(tasks.map((t) => [t.id, t]));
  const clock = utcToZoned(now.toISOString(), tz);
  const chosen = rows.filter((r) => r.chosen);
  // The same check runs again on the server before anything is saved.
  const problems = planProblems({
    day, items: chosen, tasks, calendar: calendarItems(calendar, tz), windows: dayWindows(availability, day, payload.window), now: `${clock.day}T${clock.time}`,
  });

  const formRef = useRef<HTMLFormElement>(null);
  const unsaved = useUnsaved(edited, () => formRef.current?.requestSubmit(), 'suggestions');
  const save = async () => {
    setFailure(null);
    if (!chosen.length) return setFailure('לא נבחרה אף משימה. אפשר לסמן לפחות אחת.');
    if (Object.keys(problems).length) return setFailure('יש משימה שצריך לתקן או להוציא מהסימון. עוד לא נשמר כלום.');
    try {
      await m.approve.mutateAsync({
        id: plan.id,
        items: chosen.map((r) => ({ taskId: r.taskId, version: byId.get(r.taskId)?.version ?? r.version, start: r.start, minutes: r.minutes })),
      });
      unsaved.release();
      toast.show({ text: chosen.length === 1 ? 'משימה אחת נכנסה ליומן.' : `${chosen.length} משימות נכנסו ליומן.` });
      navigate(`/calendar?view=day&day=${day}`);
    } catch (e) {
      setFailure(planErrorText(e));
    }
  };

  if (!rows.length)
    return (
      <InfoNotice>
        {payload.left.length ? 'לא נשאר ביום הזה מספיק זמן פנוי למשימות.' : 'אין כרגע משימות פתוחות שמחכות ליום הזה.'} <Link to="/tasks">לכל המשימות</Link>
      </InfoNotice>
    );
  return (
    <form
      ref={formRef}
      noValidate
      className="grid gap-s4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <InfoNotice>
        {payload.byAi ? 'הצעת AI, אפשר לערוך לפני שמירה. ה-AI יכול לטעות, ושום דבר לא משתנה עד האישור.' : 'ההצעה הזאת נבנתה בלי AI, לפי מועדים ודחיפות. אפשר לערוך, ושום דבר לא משתנה עד האישור.'}
      </InfoNotice>
      {payload.note && <p className="m-0">{payload.note}</p>}
      {payload.overload && (
        <Card tone="butter">
          <p className="m-0">
            היום הזה עמוס: המשימות שלו צריכות {durationText(payload.overload.needed)}, ויש {durationText(payload.overload.free)} פנויות. מה שלא נכנס מופיע למטה.
          </p>
        </Card>
      )}
      <ul className="list-none m-0 p-0 grid gap-s3" data-testid="plan">
        {rows.map((r) => {
          const task = byId.get(r.taskId);
          const title = task?.title ?? 'משימה שנמחקה';
          const category = categories.data?.find((c) => c.id === task?.category_id);
          const problem = r.chosen ? problems[r.taskId] : undefined;
          const end = isValidTime(r.start) && Number.isInteger(r.minutes) && r.minutes > 0 ? addMinutes(`${day}T${r.start}`, r.minutes).slice(11) : '';
          return (
            <li key={r.taskId}>
              <Card className="grid gap-s2">
                <div className="flex items-start gap-s2">
                  <label className="grid place-items-center size-touch shrink-0 cursor-pointer">
                    <input type="checkbox" checked={r.chosen} onChange={(e) => edit(r.taskId, { chosen: e.target.checked })} aria-label={`לשבץ: ${title}`} />
                  </label>
                  <div className="flex-1 min-w-0 grid gap-s1 py-s2">
                    <p className="m-0 font-bold">
                      <bdi dir="ltr">{end ? `${r.start}–${end}` : '--:--'}</bdi>
                    </p>
                    <p className="m-0 break-words">{title}</p>
                    <div className="flex flex-wrap items-center gap-s2 text-xs text-secondary">
                      {category && <CategoryBadge category={category} />}
                      <span>
                        {durationText(r.minutes || 0)}
                        {r.estimated && ' (הערכה)'}
                      </span>
                    </div>
                    {r.reason && <p className="m-0 text-sm text-secondary break-words">למה: {r.reason}</p>}
                  </div>
                </div>
                {problem && (
                  <p role="alert" className="m-0 text-sm text-danger">
                    ⚠ {problem}
                  </p>
                )}
                <Button className="w-fit" aria-expanded={r.editing} aria-label={`${r.editing ? 'סגירת העריכה' : 'עריכה'}: ${title}`} onClick={() => update(r.taskId, { editing: !r.editing })}>
                  {r.editing ? 'סגירת העריכה' : 'עריכה'}
                </Button>
                {r.editing && (
                  <div className="grid grid-cols-2 gap-s3">
                    <TextField label="שעת התחלה" type="time" value={r.start} onChange={(e) => edit(r.taskId, { start: e.target.value })} />
                    <TextField
                      label="כמה דקות"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      value={r.minutes || ''}
                      onChange={(e) => edit(r.taskId, { minutes: Number(e.target.value), estimated: false })}
                    />
                  </div>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
      {payload.left.some((l) => byId.has(l.taskId)) && (
        <section aria-labelledby="left-title" className="grid gap-s2">
          <h2 id="left-title" className="text-card font-bold">
            לא נכנסו להצעה
          </h2>
          <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg" data-testid="plan-left">
            {payload.left.map((l) => {
              const task = byId.get(l.taskId);
              return task ? (
                <li key={l.taskId} className="px-s4 py-s2 border-b border-divider last:border-b-0">
                  <Link to={`/tasks/${task.id}`} className="inline-flex items-center min-h-touch text-text break-words">
                    {task.title}
                  </Link>
                  <p className="m-0 text-sm text-secondary">{l.reason}</p>
                </li>
              ) : null;
            })}
          </ul>
          <Link to={`/tasks/postpone?ids=${payload.left.flatMap((l) => (byId.has(l.taskId) ? l.taskId : [])).join(',')}`} state={{ from: '/' }} className={cn(buttonClasses('outline'), 'w-fit')}>
            מחרכך למה שלא נכנס
          </Link>
        </section>
      )}
      {failure && <ErrorNotice>{failure}</ErrorNotice>}
      <div className="flex flex-wrap gap-s2">
        <Button type="submit" variant="primary" loading={m.approve.isPending}>
          אישור ושיבוץ, {dayText(day)} ({chosen.length})
        </Button>
        <Button
          variant="ghost"
          disabled={m.reject.isPending}
          onClick={() => {
            setEdited(false);
            m.reject.mutate(plan.id, { onError: () => setFailure(planErrorText(null)) });
          }}
        >
          לא מתאים לי
        </Button>
      </div>
      {unsaved.dialog}
    </form>
  );
}
