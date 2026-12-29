import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { Button, buttonClasses } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { CheckboxField, TextField } from '@/components/ui/field';
import { ErrorNotice, InfoNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { useCopyDay } from '@/features/postpone/api';
import { useToday } from '@/features/tasks/use-today';
import type { Task } from '@/lib/types';
import { calendarItems, taskItem, timeWarnings } from '@shared/calendar';
import { alreadyThere, copyOf, moveErrorText } from '@shared/postpone';
import { taskToForm } from '@shared/tasks';
import { addDays, isValidDay } from '@shared/zoned';
import { useAvailability, useCalendar } from './api';
import { dayText } from './view';

/** S10: copies the chosen tasks of one day to another. The preview shows what is already there; the source day does not change. */
export function DuplicateDayPage() {
  const { today } = useToday();
  const [params] = useSearchParams();
  const wanted = params.get('day') ?? '';
  const [source, setSource] = useState(isValidDay(wanted) ? wanted : today);
  const [target, setTarget] = useState(() => addDays(source < today ? today : source, source < today ? 0 : 1));
  const valid = isValidDay(source) && isValidDay(target);
  const problem = !valid ? 'יש לבחור יום מקור ויום יעד.' : target < today ? 'אפשר לשכפל להיום או לימים הבאים.' : source === target ? 'יש לבחור שני ימים שונים.' : null;
  return (
    <div className="grid gap-s5 max-w-[640px]">
      <Link to={`/calendar?view=day&day=${isValidDay(source) ? source : today}`} className="inline-flex items-center gap-s1 min-h-touch no-underline text-text font-bold w-fit">
        <ChevronRight className="size-5" aria-hidden={true} />
        חזרה ליומן
      </Link>
      <h1 className="text-title">שכפול יום</h1>
      <p className="m-0">משימות מיום אחד מועתקות ליום אחר. אירועים ומועדים של ״חייב להסתיים עד״ לא מועתקים, והיום המקורי לא משתנה.</p>
      <div className="grid grid-cols-2 gap-s3">
        <TextField label="מאיזה יום" type="date" value={source} onChange={(e) => setSource(e.target.value)} />
        <TextField label="לאיזה יום" type="date" min={today} value={target} onChange={(e) => setTarget(e.target.value)} />
      </div>
      {problem ? <InfoNotice>{problem}</InfoNotice> : <Preview key={`${source} ${target}`} source={source} target={target} />}
    </div>
  );
}

function Preview({ source, target }: { source: string; target: string }) {
  const { tz } = useToday();
  const from = useCalendar(source, source);
  const to = useCalendar(target, target);
  const availability = useAvailability();
  const copy = useCopyDay();
  const toast = useToast();
  const navigate = useNavigate();
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const [keepHours, setKeepHours] = useState(true);
  const [failure, setFailure] = useState<string | null>(null);

  const failed = [from, to].find((q) => q.isError);
  if (failed) return <ErrorNotice onRetry={() => void failed.refetch()}>לא הצלחנו לטעון את הימים.</ErrorNotice>;
  if (!from.data || !to.data) return <Loading />;
  // A task that began the evening before belongs to its own day.
  const tasks = from.data.tasks.filter((t) => taskToForm(t, tz).scheduledDate === source);
  if (!tasks.length) return <InfoNotice>אין משימות ביום הזה.</InfoNotice>;

  const there = calendarItems(to.data, tz);
  const names = there.filter((i) => i.kind === 'task' || i.kind === 'planned').map((i) => i.title);
  const copyItem = (t: Task) => {
    const item = taskItem({ ...t, ...copyOf(t, target, keepHours, [], tz) }, tz);
    return item ? { ...item, key: `copy:${t.id}`, done: false } : null;
  };
  // One that is already there is left out, unless it is chosen on purpose.
  const isChosen = (t: Task) => changed[t.id] ?? !alreadyThere(t.title, names);
  const chosen = tasks.filter(isChosen);
  const around = [...there, ...chosen.flatMap((t) => copyItem(t) ?? [])];

  const save = async () => {
    setFailure(null);
    if (!chosen.length) return setFailure('לא נבחרה אף משימה. אפשר לסמן לפחות אחת.');
    try {
      await copy.mutateAsync({ taskIds: chosen.map((t) => t.id), day: target, keepHours });
      toast.show({ text: chosen.length === 1 ? 'משימה אחת שוכפלה.' : `${chosen.length} משימות שוכפלו.` });
      navigate(`/calendar?view=day&day=${target}`);
    } catch (e) {
      setFailure(moveErrorText(e));
    }
  };
  return (
    <form
      noValidate
      className="grid gap-s4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <CheckboxField label="לשמור על השעות המקוריות" checked={keepHours} onChange={(e) => setKeepHours(e.target.checked)} />
      <h2 className="text-card font-bold">מה יתווסף ל{dayText(target)}</h2>
      <ul className="list-none m-0 p-0 grid gap-s3" data-testid="copies">
        {tasks.map((t) => {
          const item = copyItem(t);
          const same = alreadyThere(t.title, names);
          const warnings = item && isChosen(t) ? timeWarnings(item, around, availability.data ?? []) : [];
          return (
            <li key={t.id}>
              <Card className="grid gap-s2">
                <div className="flex items-start gap-s2">
                  <label className="grid place-items-center size-touch shrink-0 cursor-pointer">
                    <input type="checkbox" checked={isChosen(t)} onChange={(e) => setChanged({ ...changed, [t.id]: e.target.checked })} aria-label={`לשכפל: ${t.title}`} />
                  </label>
                  <div className="flex-1 min-w-0 grid gap-s1 py-s2">
                    <p className="m-0 font-bold break-words">{t.title}</p>
                    <p className="m-0 text-sm text-secondary">
                      {item && !item.allDay ? <bdi dir="ltr">{`${item.start.slice(11)}–${item.end.slice(11)}`}</bdi> : 'בלי שעה'}
                      {(t.subtasks_total ?? 0) > 0 && ' · עם תתי-המשימות שלה'}
                    </p>
                  </div>
                </div>
                {same && <p className="m-0 rounded-sm pastel bg-butter p-s2 text-sm">כבר יש ביום הזה משימה דומה: {same}.</p>}
                {warnings.length > 0 && <p className="m-0 text-sm">⚠ {warnings.join(' ')} אפשר לשמור גם כך.</p>}
              </Card>
            </li>
          );
        })}
      </ul>
      {failure && <ErrorNotice>{failure}</ErrorNotice>}
      <div className="flex flex-wrap gap-s2">
        <Button type="submit" variant="primary" loading={copy.isPending}>
          אישור השכפול ({chosen.length})
        </Button>
        <Link to={`/calendar?view=day&day=${source}`} className={buttonClasses('outline')}>
          ביטול
        </Link>
      </div>
    </form>
  );
}
