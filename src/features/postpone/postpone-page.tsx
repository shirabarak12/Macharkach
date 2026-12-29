import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { Button, buttonClasses } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ChoiceList } from '@/components/ui/choice';
import { TextField } from '@/components/ui/field';
import { ErrorNotice, InfoNotice, Loading } from '@/components/ui/status';
import { useAvailability, useCalendar } from '@/features/calendar/api';
import { useBack } from '@/features/calendar/links';
import { useTaskList } from '@/features/tasks/api';
import { useToday } from '@/features/tasks/use-today';
import type { Task } from '@/lib/types';
import { calendarItems, taskItem, timeWarnings } from '@shared/calendar';
import { isPostponement, lateWarning, moveErrorText, postponed, whereText, type Suggestions, type Target } from '@shared/postpone';
import { formToFields, taskToForm } from '@shared/tasks';
import { addDays, isValidDay } from '@shared/zoned';
import { usePostponeMutations, useTasksById } from './api';
import { StepsHint } from './steps-hint';
import { usePostponeGuard } from './use-postpone-guard';

const PLACES = [
  { id: 'tomorrow', label: 'למחר' },
  { id: 'date', label: 'לתאריך אחר' },
  { id: 'ai', label: 'למועד שה-AI מציע' },
  { id: 'none', label: 'ללא תאריך' },
] as const;
type Place = (typeof PLACES)[number]['id'];

/** S09: /tasks/postpone?ids=… for chosen tasks, or without ids to choose from today's open ones. */
export function PostponePage() {
  const [params] = useSearchParams();
  const back = useBack();
  const ids = [...new Set((params.get('ids') ?? '').split(',').filter(Boolean))];
  return (
    <div className="grid gap-s5 max-w-[640px]">
      <Link to={back.to} className="inline-flex items-center gap-s1 min-h-touch no-underline text-text font-bold w-fit">
        <ChevronRight className="size-5" aria-hidden={true} />
        {back.label}
      </Link>
      <h1 className="text-title">מחרכך</h1>
      {ids.length ? <Chosen ids={ids} /> : <FromToday />}
    </div>
  );
}

function Chosen({ ids }: { ids: string[] }) {
  const tasks = useTasksById(ids);
  if (tasks.isPending) return <Loading />;
  if (tasks.isError) return <ErrorNotice onRetry={tasks.refetch}>לא הצלחנו לטעון את המשימות.</ErrorNotice>;
  return <Postpone tasks={tasks.data.filter((t) => t.status !== 'completed' && !t.parent_id)} allChosen />;
}

function FromToday() {
  const { today } = useToday();
  const list = useTaskList({ query: '', categoryId: null, status: 'open', date: 'today', deleted: false, today, pageSize: 50 });
  if (list.isPending) return <Loading />;
  if (list.isError) return <ErrorNotice onRetry={() => void list.refetch()}>לא הצלחנו לטעון את המשימות.</ErrorNotice>;
  return <Postpone tasks={list.data.pages[0] ?? []} allChosen={false} />;
}

function Postpone({ tasks, allChosen }: { tasks: Task[]; allChosen: boolean }) {
  const { tz, today } = useToday();
  const { suggest, move } = usePostponeMutations();
  const guard = usePostponeGuard();
  const navigate = useNavigate();
  const back = useBack();
  const availability = useAvailability();
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const [place, setPlace] = useState<Place>('tomorrow');
  const [date, setDate] = useState('');
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const isChosen = (id: string) => changed[id] ?? allChosen;
  const chosen = tasks.filter((t) => isChosen(t.id));
  const targetOf = (t: Task): Target | null => {
    const { scheduledTime: time } = taskToForm(t, tz); // the hour stays when only the day changes
    if (place === 'tomorrow') return { day: addDays(today, 1), time };
    if (place === 'date') return isValidDay(date) && date >= today ? { day: date, time } : null;
    if (place === 'none') return { day: '', time: '' };
    const s = suggestions?.items.find((i) => i.taskId === t.id);
    return s ? { day: s.day, time: s.time } : null;
  };
  const moves = chosen.flatMap((task) => {
    const to = targetOf(task);
    if (!to) return [];
    const form = postponed(task, to, tz);
    return [{ task, to, form, item: taskItem({ ...task, ...formToFields(form, tz) }, tz) }];
  });
  const days = moves.flatMap((x) => x.to.day || []).sort();
  const calendar = useCalendar(days[0] ?? today, days.at(-1) ?? today, days.length > 0);
  const others = calendar.data ? calendarItems(calendar.data, tz).filter((i) => !moves.some((x) => i.key === `task:${x.task.id}`)) : [];
  const around = [...others, ...moves.flatMap((x) => x.item ?? [])];

  const askAi = (ids: string[]) => {
    setSuggestions(null);
    setFailure(null);
    if (ids.length) suggest.mutate(ids, { onSuccess: setSuggestions, onError: () => setFailure('לא הצלחנו להציע מועד. אפשר לנסות שוב, או לבחור תאריך.') });
  };
  const choosePlace = (next: Place) => {
    setPlace(next);
    setFailure(null);
    if (next === 'ai') askAi(chosen.map((t) => t.id));
  };
  const save = async () => {
    setFailure(null);
    if (!chosen.length) return setFailure('לא נבחרה אף משימה. אפשר לסמן לפחות אחת.');
    if (moves.length < chosen.length) return setFailure(place === 'date' ? 'יש לבחור תאריך מהיום והלאה.' : 'עוד אין הצעה לכל המשימות. אפשר לבקש הצעה חדשה.');
    const counted = moves.filter((x) => isPostponement(taskToForm(x.task, tz).scheduledDate, x.to.day));
    if (!(await guard.mayPostpone(counted.length, counted.length === 1 ? (counted[0]?.task.id ?? null) : null))) return;
    try {
      await move.mutateAsync(moves.map(({ task, to }) => ({ taskId: task.id, version: task.version, ...to })));
      navigate(back.to);
    } catch (e) {
      setFailure(moveErrorText(e));
    }
  };

  if (!tasks.length) return <InfoNotice>אין כאן משימות פתוחות לדחות.</InfoNotice>;
  return (
    <form
      noValidate
      className="grid gap-s4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <ChoiceList legend="לאן לדחות?" name="place" options={PLACES} value={place} onChange={choosePlace} />
      {place === 'date' && (
        <div className="max-w-[240px]">
          <TextField label="לאיזה תאריך" type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
      )}
      {place === 'ai' && suggest.isPending && <Loading label="מחפשים זמן פנוי…" />}
      {place === 'ai' && suggestions && (
        <InfoNotice>{suggestions.byAi ? 'הצעת AI. היא יכולה לטעות, ושום דבר לא משתנה עד האישור.' : 'ההצעה הזאת נבנתה בלי AI, לפי הזמן הפנוי ביומן. שום דבר לא משתנה עד האישור.'}</InfoNotice>
      )}
      <ul className="list-none m-0 p-0 grid gap-s3" data-testid="postpone">
        {tasks.map((t) => {
          const { scheduledDate: day, scheduledTime: time } = taskToForm(t, tz);
          const m = moves.find((x) => x.task.id === t.id);
          const late = m && lateWarning(m.form);
          const warnings = [...(late ? [late] : []), ...(m?.item ? timeWarnings(m.item, around, availability.data ?? []) : [])];
          const reason = place === 'ai' && m ? suggestions?.items.find((s) => s.taskId === t.id)?.reason : undefined;
          return (
            <li key={t.id}>
              <Card className="grid gap-s2">
                <div className="flex items-start gap-s2">
                  <label className="grid place-items-center size-touch shrink-0 cursor-pointer">
                    <input type="checkbox" checked={isChosen(t.id)} onChange={(e) => setChanged({ ...changed, [t.id]: e.target.checked })} aria-label={`לדחות: ${t.title}`} />
                  </label>
                  <div className="flex-1 min-w-0 grid gap-s1 py-s2">
                    <p className="m-0 font-bold break-words">{t.title}</p>
                    <p className="m-0 text-sm text-secondary">עכשיו: {whereText({ day, time }, today)}</p>
                    {m && <p className="m-0">יעבור: {whereText(m.to, today)}</p>}
                    {reason && <p className="m-0 text-sm text-secondary break-words">למה: {reason}</p>}
                  </div>
                </div>
                {warnings.length > 0 && <p className="m-0 text-sm">⚠ {warnings.join(' ')} אפשר לשמור גם כך.</p>}
                <StepsHint task={t} />
              </Card>
            </li>
          );
        })}
      </ul>
      {place === 'ai' && !suggest.isPending && chosen.length > 0 && (
        <Button className="w-fit" onClick={() => askAi(chosen.map((t) => t.id))}>
          הצעה חדשה
        </Button>
      )}
      {failure && <ErrorNotice>{failure}</ErrorNotice>}
      <div className="flex flex-wrap gap-s2">
        <Button type="submit" variant="primary" loading={move.isPending} disabled={suggest.isPending}>
          אישור הדחייה ({chosen.length})
        </Button>
        <Link to={back.to} className={buttonClasses('outline')}>
          ביטול
        </Link>
      </div>
      {guard.dialog}
    </form>
  );
}
