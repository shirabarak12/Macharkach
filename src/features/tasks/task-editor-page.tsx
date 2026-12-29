import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Button, buttonClasses } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { SelectField } from '@/components/ui/select';
import { ChoiceDialog, ConfirmDialog } from '@/components/ui/dialog';
import { ErrorNotice, InfoNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { useCategories } from '@/features/categories/api';
import { useBack } from '@/features/calendar/links';
import { TimeWarnings } from '@/features/calendar/time-warnings';
import { StepsHint } from '@/features/postpone/steps-hint';
import { usePostponeGuard } from '@/features/postpone/use-postpone-guard';
import type { Task } from '@/lib/types';
import { cn } from '@/lib/cn';
import {
  LEVELS,
  PAST_DATE_TEXT,
  TASK_ERROR_TEXT,
  TASK_STATUSES,
  classifyTaskError,
  emptyTaskForm,
  formToFields,
  hasDetails,
  pastDates,
  taskFormSchema,
  taskToForm,
  type TaskErrorKind,
  type TaskForm,
} from '@shared/tasks';
import { DEFAULT_TASK_MINUTES, addMinutes, type CalendarItem } from '@shared/calendar';
import { isPostponement, lateWarning } from '@shared/postpone';
import { isValidDay, isValidTime } from '@shared/zoned';
import {
  dayOfWeek,
  followDay,
  formToRule,
  formToTemplate,
  infoToForm,
  noRecurrence,
  recurrenceErrors,
  sameRecurrence,
  type RecurrenceErrors,
  type RecurrenceForm,
  type RecurrenceInfo,
} from '@shared/recurrence';
import { useRecurrence, useTask, useTaskMutations } from './api';
import { RecurrenceSection } from './recurrence-section';
import { DraftSubtasks, SubtasksSection, newSubtask } from './subtasks-section';
import { useToday } from './use-today';
import { removedText } from './use-task-actions';
import { useUnsaved } from './use-unsaved';

const DETAIL_FIELDS = ['description', 'dueDate', 'dueTime', 'durationMinutes', 'urgency', 'status'] as const;

function BackToTasks() {
  const back = useBack();
  return (
    <Link to={back.to} className="inline-flex items-center gap-s1 min-h-touch no-underline text-text font-bold w-fit">
      <ChevronRight className="size-5" aria-hidden={true} />
      {back.label}
    </Link>
  );
}

/** S05: /tasks/new and /tasks/:id */
export function TaskEditorPage() {
  const { id } = useParams();
  const task = useTask(id);
  const repeats = Boolean(task.data?.recurrence_id);
  const series = useRecurrence(id, repeats);
  if (!id) return <TaskEditor task={null} series={null} />;
  if (task.isPending || (repeats && series.isPending)) return <Loading label="טוען משימה…" />;
  if (task.isError || series.isError)
    return (
      <div className="grid gap-s4 max-w-[640px]">
        <BackToTasks />
        <ErrorNotice onRetry={() => void (task.isError ? task : series).refetch()}>לא הצלחנו לטעון את המשימה.</ErrorNotice>
      </div>
    );
  if (!task.data)
    return (
      <div className="grid gap-s4 max-w-[640px]">
        <BackToTasks />
        <ErrorNotice>המשימה לא נמצאה. ייתכן שנמחקה.</ErrorNotice>
      </div>
    );
  return <TaskEditor key={task.data.id} task={task.data} series={series.data ?? null} />;
}

/** What a save or a deletion is about: this occurrence, or this one and all the following ones. */
type Scope = 'this' | 'future' | 'stop';
const SCOPES = [
  { id: 'this', label: 'רק הפעם הזאת' },
  { id: 'future', label: 'הפעם הזאת וכל הבאות' },
] as const;
/** The recurrence as edited, and the date it was edited for: a weekly task follows a change of its date. */
type Repeat = { form: RecurrenceForm; day: string };

const repeatOf = (series: RecurrenceInfo | null, day: string): Repeat => ({ form: series?.active ? infoToForm(series) : noRecurrence, day });

function TaskEditor({ task, series }: { task: Task | null; series: RecurrenceInfo | null }) {
  const { tz, today } = useToday();
  const categories = useCategories();
  const m = useTaskMutations();
  const toast = useToast();
  const navigate = useNavigate();
  const back = useBack();
  const [errorKind, setErrorKind] = useState<TaskErrorKind | null>(null);
  const latest = useTask(task?.id);
  const latestSeries = useRecurrence(task?.id, Boolean(task?.recurrence_id));
  // What this screen started from. Later changes elsewhere are a conflict, not a silent refresh.
  const [base, setBase] = useState({ task, series });
  const active = base.series?.active ? base.series : null;
  const isSubtask = Boolean(task?.parent_id);
  const group = task?.shared_group ?? null;

  const initial = base.task ? taskToForm(base.task, tz) : emptyTaskForm;
  const form = useForm<TaskForm>({ resolver: zodResolver(taskFormSchema), defaultValues: initial });
  const { errors, isSubmitting, isDirty } = form.formState;
  const [date, time, minutes, status, dueDate, dueTime] = useWatch({
    control: form.control,
    name: ['scheduledDate', 'scheduledTime', 'durationMinutes', 'status', 'dueDate', 'dueTime'],
  });
  const late = status === 'completed' ? null : lateWarning({ ...initial, scheduledDate: date, scheduledTime: time, dueDate, dueTime });
  const guard = usePostponeGuard();
  const [repeat, setRepeat] = useState<Repeat>(() => repeatOf(series, initial.scheduledDate));
  const [repeatErrors, setRepeatErrors] = useState<RecurrenceErrors>({});
  const [subtasks, setSubtasks] = useState<string[]>([]);
  const [subtaskText, setSubtaskText] = useState('');
  const [details, setDetails] = useState(() => hasDetails(initial) || Boolean(series?.active || task?.subtasks_total));
  const [ask, setAsk] = useState<'save' | 'stop' | 'delete' | null>(null);
  const [lastScope, setLastScope] = useState<Scope>('this');

  // The task as it would appear in the calendar, for a word about what else is at that time.
  const at = `${date}T${time}`;
  const draft: CalendarItem | null =
    isValidDay(date) && isValidTime(time) && !isSubtask
      ? { key: `task:${task?.id ?? ''}`, kind: 'task', title: '', categoryId: null, done: status === 'completed', allDay: false, start: at, end: addMinutes(at, minutes || DEFAULT_TASK_MINUTES) }
      : null;

  // An occurrence that was moved on its own still belongs to its original day in the series.
  const startOf = (day: string) => (active && base.task?.occurrence_key && day === initial.scheduledDate ? base.task.occurrence_key : day);
  const start = startOf(date);
  const monthDay = active?.month_day && start === base.task?.occurrence_key ? active.month_day : Number(start.slice(8));
  const recurrence = followDay(repeat.form, repeat.day, date);
  const recurrenceChanged = active !== null && !sameRecurrence(repeat.form, infoToForm(active));

  useEffect(() => {
    form.setFocus('title');
  }, [form]);

  const changeRecurrence = (next: RecurrenceForm) => {
    // A task that repeats needs a first day; today is a good start.
    const day = next.frequency && !date ? today : date;
    if (day !== date) form.setValue('scheduledDate', day, { shouldValidate: true, shouldDirty: true });
    const needsWeekday = next.frequency === 'weekly' && recurrence.frequency !== 'weekly' && !next.weekdays.length;
    setRepeat({ form: needsWeekday ? { ...next, weekdays: [dayOfWeek(day)] } : next, day });
    setRepeatErrors({});
  };

  // A mistake inside the closed section must be seen.
  const onInvalid = (invalid: Partial<Record<keyof TaskForm, unknown>>) => {
    if (DETAIL_FIELDS.some((name) => invalid[name])) setDetails(true);
  };

  /** True when a series can start or go on from this form. */
  const seriesIsValid = (values: TaskForm) => {
    const day = values.scheduledDate;
    const tooEarly = !active && day < today;
    if (!day || tooEarly) {
      form.setError('scheduledDate', { message: day ? 'משימה חוזרת מתחילה היום או אחר כך' : 'למשימה חוזרת צריך תאריך' }, { shouldFocus: true });
      return false;
    }
    const found = recurrenceErrors(recurrence, startOf(day));
    setRepeatErrors(found);
    if (Object.keys(found).length) setDetails(true);
    return !Object.keys(found).length;
  };

  const save = async (values: TaskForm, scope: Scope, from = base) => {
    setAsk(null);
    setErrorKind(null);
    setLastScope(scope);
    const postpones = task !== null && !isSubtask && scope !== 'future' && values.status !== 'completed' && isPostponement(initial.scheduledDate, values.scheduledDate);
    if (!(await guard.mayPostpone(postpones ? 1 : 0, task?.id ?? null))) return;
    const id = task?.id ?? null;
    const version = from.task?.version ?? null;
    const typed = subtaskText.trim();
    try {
      if (id && typed) {
        await m.save.mutateAsync({ id: null, fields: newSubtask(id, typed, tz), expectedVersion: null });
        setSubtaskText('');
      }
      const drafts = id ? [] : [...subtasks, ...(typed ? [typed] : [])];
      const fields = formToFields(values, tz);
      const rule = formToRule(recurrence, startOf(values.scheduledDate));
      if (id && version && from.series && scope === 'stop') {
        await m.stopSeries.mutateAsync({ id, ruleVersion: from.series.version, deleteThis: false, save: { fields, expectedVersion: version } });
      } else if (id && version && from.series && scope === 'future' && rule) {
        await m.changeFuture.mutateAsync({ id, rule, template: formToTemplate(values), expectedVersion: version, ruleVersion: from.series.version });
      } else if (!active && rule) {
        await m.createSeries.mutateAsync({ id, rule, template: formToTemplate(values, drafts), expectedVersion: version });
      } else {
        await m.save.mutateAsync({ id, fields: drafts.length ? { ...fields, subtasks: drafts } : fields, expectedVersion: version });
      }
      toast.show({ text: task ? 'המשימה נשמרה.' : 'המשימה נוספה.' });
      unsaved.release();
      navigate(back.to);
    } catch (e) {
      setErrorKind(classifyTaskError(e));
    }
  };

  const onSubmit = form.handleSubmit(async (values) => {
    const past = pastDates(values, initial, today);
    for (const field of past) form.setError(field, { message: PAST_DATE_TEXT }, { shouldFocus: field === past[0] });
    if (past.includes('dueDate')) setDetails(true);
    if (past.length) return;
    if (recurrence.frequency && (!active || recurrenceChanged) && !seriesIsValid(values)) return;
    if (!active) return save(values, 'this');
    if (!recurrence.frequency) return setAsk('stop');
    // The status is always of one occurrence, so a change of it alone needs no question.
    const onlyStatus = JSON.stringify({ ...values, status: '' }) === JSON.stringify({ ...initial, status: '' });
    if (onlyStatus && !recurrenceChanged) return save(values, 'this');
    setAsk('save');
  }, onInvalid);

  const repeatDirty = !sameRecurrence(repeat.form, active ? infoToForm(active) : noRecurrence);
  const unsaved = useUnsaved(isDirty || repeatDirty || subtasks.length > 0 || subtaskText.trim() !== '', () => void onSubmit());

  const chooseSave = (scope: 'this' | 'future') => {
    const values = form.getValues();
    if (scope === 'future' && !seriesIsValid(values)) return setAsk(null);
    void save(values, scope);
  };

  // Conflict: show what is on the server; the user decides. Nothing is overwritten silently.
  const fetchLatest = async () => {
    const fresh = await latest.refetch();
    if (!fresh.data) return null;
    const rule = fresh.data.recurrence_id ? await latestSeries.refetch() : null;
    return { task: fresh.data, series: rule?.data ?? null };
  };
  const loadLatest = async () => {
    const fresh = await fetchLatest();
    if (!fresh) return;
    setBase(fresh);
    const values = taskToForm(fresh.task, tz);
    form.reset(values);
    setRepeat(repeatOf(fresh.series, values.scheduledDate));
    setDetails(hasDetails(values) || Boolean(fresh.series?.active || fresh.task.subtasks_total));
    setErrorKind(null);
    toast.show({ text: 'נטענה הגרסה העדכנית של המשימה.' });
  };
  const keepMine = async () => {
    const fresh = await fetchLatest();
    if (!fresh) return;
    // The series itself ended or was replaced meanwhile: there is nothing left to change it from here.
    if (lastScope !== 'this' && !fresh.series?.active) return loadLatest();
    await form.handleSubmit((values) => save(values, lastScope, fresh), onInvalid)();
  };

  const remove = async (scope: 'this' | 'future') => {
    setAsk(null);
    if (!base.task) return;
    const { id } = base.task;
    try {
      if (scope === 'future' && active) {
        await m.stopSeries.mutateAsync({ id, ruleVersion: active.version, deleteThis: true });
        toast.show({ text: 'הפעם הזאת והפעמים הבאות הועברו לסל המחזור.' });
      } else {
        await m.remove.mutateAsync(base.task);
        toast.show({
          text: removedText(base.task),
          actionLabel: 'ביטול',
          onAction: () => m.restore.mutate(id, { onSuccess: () => toast.show({ text: 'המשימה הוחזרה.' }) }),
        });
      }
      unsaved.release();
      navigate(back.to);
    } catch (e) {
      setErrorKind(classifyTaskError(e));
    }
  };

  return (
    <div className="grid gap-s5 max-w-[640px]">
      <BackToTasks />
      <h1 className="text-title">{task ? 'פרטי משימה' : 'משימה חדשה'}</h1>
      {task && <StepsHint task={task} />}
      {group && (
        <InfoNotice>
          המשימה מהקבוצה <Link to={`/groups/${group.id}`}>{group.name}</Link>. את השם ואת המועד האחרון משנים שם. כל השאר נשאר רק כאן.
        </InfoNotice>
      )}
      <form noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-s4">
        <TextField label="שם המשימה" required readOnly={group !== null} maxLength={200} error={errors.title?.message} {...form.register('title')} />
        <fieldset className="border-0 p-0 m-0 min-w-0">
          <legend className="sr-only">מתי</legend>
          <div className="grid grid-cols-2 gap-s3">
            <TextField label="מתי" type="date" min={today} error={errors.scheduledDate?.message} {...form.register('scheduledDate')} />
            <TextField label="שעה (לא חובה)" type="time" error={errors.scheduledTime?.message} {...form.register('scheduledTime')} />
          </div>
        </fieldset>
        <TimeWarnings item={draft} />
        <div role="status">{late && <InfoNotice>{late} אפשר לשמור גם כך.</InfoNotice>}</div>

        <Controller
          control={form.control}
          name="categoryId"
          render={({ field }) => (
            <SelectField label="קטגוריה" value={field.value ?? ''} onChange={(e) => field.onChange(e.target.value || null)}>
              <option value="">ללא קטגוריה</option>
              {(categories.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
          )}
        />

        <div>
          <Button variant="ghost" aria-expanded={details} aria-controls="task-details" onClick={() => setDetails(!details)}>
            <ChevronDown className={cn('size-5', details && 'rotate-180')} aria-hidden={true} />
            {details ? 'פחות פרטים' : 'עוד פרטים'}
          </Button>
        </div>

        <div id="task-details" hidden={!details} className={cn(details && 'grid gap-s4')}>
          <div className="grid gap-s1">
            <label htmlFor="task-description" className="font-bold">
              תיאור
            </label>
            <textarea
              id="task-description"
              rows={3}
              maxLength={5000}
              className="w-full min-h-[96px] rounded-md border border-control-border bg-panel text-text px-s3 py-s2 resize-y"
              {...form.register('description')}
            />
          </div>

          <fieldset className="grid gap-s3 border border-divider rounded-lg p-s4 m-0 min-w-0">
            <legend className="font-bold px-s1">חייב להסתיים עד</legend>
            <div className="grid grid-cols-2 gap-s3">
              <TextField label="תאריך" type="date" readOnly={group !== null} min={today} error={errors.dueDate?.message} {...form.register('dueDate')} />
              <TextField label="שעה" type="time" readOnly={group !== null} error={errors.dueTime?.message} {...form.register('dueTime')} />
            </div>
            <p className="m-0 text-sm text-secondary">שינוי של ״מתי״ לא משנה את המועד הזה.</p>
          </fieldset>

          <Controller
            control={form.control}
            name="durationMinutes"
            render={({ field }) => (
              <TextField
                ref={field.ref}
                label="כמה זמן זה ייקח (בדקות)"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={field.value ?? ''}
                onChange={(e) => field.onChange(e.target.value === '' ? null : Number(e.target.value))}
                error={errors.durationMinutes?.message}
              />
            )}
          />

          <div className="grid grid-cols-2 gap-s4">
            <Controller
              control={form.control}
              name="urgency"
              render={({ field }) => (
                <SelectField label="דחיפות" value={field.value ?? ''} onChange={(e) => field.onChange(e.target.value ? Number(e.target.value) : null)}>
                  <option value="">לא נבחרה</option>
                  {LEVELS.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
                </SelectField>
              )}
            />
            <SelectField label="סטטוס" {...form.register('status')}>
              {TASK_STATUSES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </SelectField>
          </div>

          {!isSubtask && (
            <>
              {task ? (
                <SubtasksSection taskId={task.id} tz={tz} text={subtaskText} onText={setSubtaskText} />
              ) : (
                <DraftSubtasks titles={subtasks} onTitles={setSubtasks} text={subtaskText} onText={setSubtaskText} />
              )}
              {!group && <RecurrenceSection value={recurrence} onChange={changeRecurrence} start={start} monthDay={monthDay} errors={repeatErrors} />}
            </>
          )}
        </div>

        {errorKind && (
          <ErrorNotice>
            {TASK_ERROR_TEXT[errorKind]}
            {errorKind === 'conflict' && (
              <span className="flex flex-wrap gap-s2 mt-s2">
                <Button variant="outline" onClick={() => void loadLatest()}>
                  טעינת הגרסה העדכנית
                </Button>
                <Button variant="outline" onClick={() => void keepMine()}>
                  שמירת השינויים שלי בכל זאת
                </Button>
              </span>
            )}
          </ErrorNotice>
        )}

        <div className="flex flex-wrap gap-s2">
          <Button type="submit" variant="primary" loading={isSubmitting || m.changeFuture.isPending || m.save.isPending}>
            שמירה
          </Button>
          <Link to={back.to} className={buttonClasses('outline')}>
            ביטול
          </Link>
          {task && (
            <Button variant="danger" className="ms-auto" loading={m.remove.isPending} onClick={() => (active ? setAsk('delete') : void remove('this'))}>
              מחיקה
            </Button>
          )}
        </div>
      </form>

      {unsaved.dialog}
      {guard.dialog}
      <ChoiceDialog
        open={ask === 'save'}
        title="המשימה הזאת חוזרת. מה לשנות?"
        choices={recurrenceChanged ? SCOPES.slice(1) : SCOPES}
        onChoose={chooseSave}
        onCancel={() => setAsk(null)}
      >
        <p className="m-0">
          {recurrenceChanged ? 'שינוי של החזרה חל על הפעם הזאת ועל כל הפעמים הבאות.' : 'פעמים שהושלמו או ששונו בנפרד יישארו כמו שהן.'}
        </p>
      </ChoiceDialog>
      <ChoiceDialog open={ask === 'delete'} title="המשימה הזאת חוזרת. מה למחוק?" choices={SCOPES} danger onChoose={(scope) => void remove(scope)} onCancel={() => setAsk(null)}>
        <p className="m-0">אפשר לשחזר מסל המחזור במשך 30 יום.</p>
      </ChoiceDialog>
      <ConfirmDialog
        open={ask === 'stop'}
        title="להפסיק את החזרה?"
        confirmLabel="הפסקת החזרה"
        onConfirm={() => void save(form.getValues(), 'stop')}
        onCancel={() => setAsk(null)}
      >
        <p className="m-0">המשימה הזאת תישאר. הפעמים הבאות שעוד לא הושלמו יעברו לסל המחזור.</p>
      </ConfirmDialog>
    </div>
  );
}
