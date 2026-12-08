import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronRight } from 'lucide-react';
import { Button, buttonClasses } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { SelectField } from '@/components/ui/select';
import { ChoiceDialog, ConfirmDialog } from '@/components/ui/dialog';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { useCategories } from '@/features/categories/api';
import type { Task } from '@/lib/database.types';
import {
  LEVELS,
  TASK_ERROR_TEXT,
  TASK_STATUSES,
  classifyTaskError,
  emptyTaskForm,
  formToFields,
  formToTemplate,
  taskFormSchema,
  taskToForm,
  type TaskErrorKind,
  type TaskForm,
} from '@shared/tasks';
import { addDays } from '@shared/zoned';
import { formToRule, noRecurrence, recurrenceFormSchema, ruleToForm, type RecurrenceForm } from '@shared/recurrence';
import { useRecurrenceRule, useTask, useTaskMutations } from './api';
import { DependenciesSection } from './dependencies-section';
import { RecurrenceSection } from './recurrence-section';
import { SubtasksSection } from './subtasks-section';
import { dependentsCount, dependentsText } from './use-task-actions';
import { useToday } from './use-today';

function BackToTasks({ parentId }: { parentId?: string | null | undefined }) {
  return (
    <Link
      to={parentId ? `/tasks/${parentId}` : '/tasks'}
      className="inline-flex items-center gap-s1 min-h-touch no-underline text-text font-bold w-fit"
    >
      <ChevronRight className="size-5" aria-hidden={true} />
      {parentId ? 'חזרה למשימה הראשית' : 'חזרה למשימות'}
    </Link>
  );
}

/** Compares the series settings, ignoring the start day. */
function sameRule(a: RecurrenceForm, b: RecurrenceForm) {
  const norm = (r: RecurrenceForm) =>
    JSON.stringify(formToRule(r, '2000-01-01') && { ...formToRule(r, '2000-01-01'), weekdays: r.frequency === 'weekly' ? [...r.weekdays].sort() : null });
  return norm(a) === norm(b);
}

type Pending =
  | { kind: 'scope'; values: TaskForm; ruleChanged: boolean }
  | { kind: 'stop'; values: TaskForm }
  | { kind: 'delete-scope' }
  | { kind: 'dependents'; count: number; retry: () => Promise<void> };

/** S05: /tasks/new and /tasks/:id */
export function TaskEditorPage() {
  const { id } = useParams();
  const task = useTask(id);
  if (!id) return <TaskEditor task={null} />;
  if (task.isPending) return <Loading label="טוען משימה…" />;
  if (task.isError)
    return (
      <div className="grid gap-s4 max-w-[640px]">
        <BackToTasks />
        <ErrorNotice onRetry={() => void task.refetch()}>לא הצלחנו לטעון את המשימה.</ErrorNotice>
      </div>
    );
  if (!task.data)
    return (
      <div className="grid gap-s4 max-w-[640px]">
        <BackToTasks />
        <ErrorNotice>המשימה לא נמצאה. ייתכן שנמחקה.</ErrorNotice>
      </div>
    );
  return <TaskEditor key={task.data.id} task={task.data} />;
}

function TaskEditor({ task }: { task: Task | null }) {
  const { tz, today } = useToday();
  const categories = useCategories();
  const m = useTaskMutations();
  const toast = useToast();
  const navigate = useNavigate();
  const [errorKind, setErrorKind] = useState<TaskErrorKind | null>(null);
  const latest = useTask(task?.id);
  const parent = useTask(task?.parent_id ?? undefined);
  const ruleQuery = useRecurrenceRule(task?.recurrence_id);
  const rule = ruleQuery.data ?? null;
  const [baseVersion, setBaseVersion] = useState<number | null>(task?.version ?? null);
  const [recurrence, setRecurrence] = useState<RecurrenceForm>(noRecurrence);
  const [ruleLoadedFor, setRuleLoadedFor] = useState<string | null>(null);
  const [recErrors, setRecErrors] = useState<Partial<Record<keyof RecurrenceForm, string>>>({});
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  // Fill the recurrence section once the series has loaded (adjusting state during render, no effect needed).
  if (rule && ruleLoadedFor !== `${rule.id}:${rule.version}`) {
    setRuleLoadedFor(`${rule.id}:${rule.version}`);
    setRecurrence(ruleToForm(rule, rule.max_count));
  }

  const isSubtask = Boolean(task?.parent_id);
  const isOccurrence = Boolean(task?.recurrence_id);
  const seriesActive = Boolean(rule && !rule.replaced_by && !rule.stopped_at);
  const lockedNote =
    isOccurrence && rule && !seriesActive
      ? 'המופע הזה שייך לסדרה שהשתנתה או הופסקה, ולכן שינויים כאן חלים רק עליו.'
      : undefined;
  const recurring = recurrence.frequency !== null && !lockedNote;
  const backTo = task?.parent_id ? `/tasks/${task.parent_id}` : '/tasks';

  const form = useForm<TaskForm>({
    resolver: zodResolver(taskFormSchema),
    defaultValues: task ? taskToForm(task, tz) : emptyTaskForm,
  });
  const { errors, isSubmitting } = form.formState;
  const dueDate = useWatch({ control: form.control, name: 'dueDate' });

  useEffect(() => {
    form.setFocus('title');
  }, [form]);

  const fail = (e: unknown) => setErrorKind(classifyTaskError(e));
  const done = (text: string) => {
    toast.show({ text });
    navigate(backTo);
  };
  const current = (): Task | null => (task ? { ...task, version: baseVersion ?? task.version } : null);

  const saveOnly = async (values: TaskForm, expectedVersion: number | null) => {
    await m.save.mutateAsync({ id: task?.id ?? null, fields: formToFields(values, tz), expectedVersion });
  };

  const submitWith = (expectedVersion: number | null) =>
    form.handleSubmit(async (values) => {
      setErrorKind(null);
      setRecErrors({});
      if (recurring) {
        const parsed = recurrenceFormSchema.safeParse(recurrence);
        if (!parsed.success) {
          setRecErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
          return;
        }
        if (!values.dueDate) {
          form.setError('dueDate', { message: 'למשימה חוזרת יש לבחור תאריך התחלה' });
          return;
        }
      }
      try {
        if (isOccurrence && seriesActive && rule) {
          if (!recurring) setPending({ kind: 'stop', values });
          else setPending({ kind: 'scope', values, ruleChanged: !sameRule(recurrence, ruleToForm(rule, rule.max_count)) });
          return;
        }
        if (recurring && !isOccurrence) {
          const nextRule = formToRule(recurrence, values.dueDate);
          if (!nextRule) return;
          const t = task ? { ...task, version: expectedVersion ?? task.version } : null;
          await m.recurrenceCreate.mutateAsync({ rule: nextRule, template: formToTemplate(values), task: t });
          done(task ? 'המשימה נשמרה כמשימה חוזרת.' : 'המשימה החוזרת נוספה.');
          return;
        }
        await saveOnly(values, expectedVersion);
        done(task ? 'המשימה נשמרה.' : 'המשימה נוספה.');
      } catch (e) {
        fail(e);
      }
    });
  const onSubmit = submitWith(baseVersion);

  const chooseScope = async (choice: string) => {
    if (!pending || !task || !rule || !task.occurrence_key) return;
    setBusy(true);
    try {
      if (pending.kind === 'scope' && choice === 'this') {
        await saveOnly(pending.values, baseVersion);
        setPending(null);
        done('המופע נשמר. שאר הסדרה לא השתנתה.');
      } else if (pending.kind === 'scope' && choice === 'future') {
        const nextRule = formToRule(recurrence, pending.values.dueDate);
        if (!nextRule) return;
        await m.recurrenceUpdateFuture.mutateAsync({
          rule,
          fromDay: task.occurrence_key,
          next: nextRule,
          template: formToTemplate(pending.values),
        });
        setPending(null);
        done('המופע הזה וכל המופעים הבאים עודכנו. מופעים קודמים לא השתנו.');
      } else if (pending.kind === 'stop') {
        const values = pending.values;
        const stop = async (removeDependencies: boolean) => {
          await saveOnly(values, baseVersion);
          await m.recurrenceStop.mutateAsync({ rule, fromDay: addDays(task.occurrence_key ?? today, 1), removeDependencies });
          setPending(null);
          done('החזרתיות הופסקה. המופע הזה נשמר.');
        };
        await runWithDependents(() => stop(false), () => stop(true));
      }
    } catch (e) {
      setPending(null);
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  /** Runs an action; if other tasks wait for what is deleted, asks first (PRD FR02). */
  const runWithDependents = async (first: () => Promise<void>, confirmed: () => Promise<void>) => {
    try {
      await first();
    } catch (e) {
      if (classifyTaskError(e) !== 'has_dependents') throw e;
      setPending({ kind: 'dependents', count: dependentsCount(e), retry: confirmed });
    }
  };

  // Conflict: show what is on the server; the user decides. Nothing is overwritten silently.
  const loadLatest = async () => {
    const fresh = await latest.refetch();
    void ruleQuery.refetch();
    if (fresh.data) {
      setBaseVersion(fresh.data.version);
      form.reset(taskToForm(fresh.data, tz));
      setErrorKind(null);
      toast.show({ text: 'נטענה הגרסה העדכנית של המשימה.' });
    }
  };
  const keepMine = async () => {
    const fresh = await latest.refetch();
    await ruleQuery.refetch();
    if (fresh.data) {
      setBaseVersion(fresh.data.version);
      setErrorKind(null);
      await submitWith(fresh.data.version)();
    }
  };

  const deleteThis = async () => {
    const t = current();
    if (!t) return;
    const run = async (removeDependencies: boolean) => {
      await m.remove.mutateAsync({ task: t, removeDependencies });
      setPending(null);
      toast.show({
        text: removeDependencies ? 'המשימה הועברה לסל המחזור והתלות הוסרה.' : 'המשימה הועברה לסל המחזור.',
        actionLabel: 'ביטול',
        onAction: () => m.restore.mutate(t.id, { onSuccess: () => toast.show({ text: 'המשימה הוחזרה.' }) }),
      });
      navigate(backTo);
    };
    await runWithDependents(() => run(false), () => run(true));
  };
  const deleteFuture = async () => {
    if (!rule || !task?.occurrence_key) return;
    const key = task.occurrence_key;
    const run = async (removeDependencies: boolean) => {
      await m.recurrenceStop.mutateAsync({ rule, fromDay: key, removeDependencies });
      setPending(null);
      done('המופע הזה וכל המופעים הבאים הועברו לסל המחזור. מופעים שהושלמו נשמרו.');
    };
    await runWithDependents(() => run(false), () => run(true));
  };

  const remove = async () => {
    if (!task) return;
    setErrorKind(null);
    if (isOccurrence && seriesActive) {
      setPending({ kind: 'delete-scope' });
      return;
    }
    try {
      await deleteThis();
    } catch (e) {
      fail(e);
    }
  };
  const chooseDelete = async (choice: string) => {
    setBusy(true);
    try {
      setPending(null);
      if (choice === 'this') await deleteThis();
      else await deleteFuture();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const levelSelect = (name: 'urgency' | 'importance', label: string) => (
    <Controller
      control={form.control}
      name={name}
      render={({ field }) => (
        <SelectField
          label={label}
          value={field.value ?? ''}
          onChange={(e) => field.onChange(e.target.value ? Number(e.target.value) : null)}
        >
          <option value="">לא נבחר</option>
          {LEVELS.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </SelectField>
      )}
    />
  );

  const durationField = (
    <Controller
      control={form.control}
      name="durationMinutes"
      render={({ field }) => (
        <TextField
          label="משך משוער (דקות)"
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
  );

  return (
    <div className="grid gap-s5 max-w-[640px]">
      <BackToTasks parentId={task?.parent_id} />
      <div className="grid gap-s1">
        <h1 className="text-title">{task ? (isSubtask ? 'פרטי תת-משימה' : 'פרטי משימה') : 'משימה חדשה'}</h1>
        {isSubtask && parent.data && (
          <p className="m-0 text-secondary">
            חלק מהמשימה: <Link to={`/tasks/${parent.data.id}`}>{parent.data.title}</Link>
          </p>
        )}
        {isOccurrence && <p className="m-0 text-secondary">זה מופע אחד של משימה חוזרת.</p>}
      </div>
      <form noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-s4">
        <TextField label="שם המשימה" required maxLength={200} error={errors.title?.message} {...form.register('title')} />
        <div className="grid gap-s1">
          <label htmlFor="task-description" className="font-bold">
            תיאור (אופציונלי)
          </label>
          <textarea
            id="task-description"
            rows={3}
            maxLength={5000}
            className="w-full min-h-[96px] rounded-md border border-control-border bg-panel text-text px-s3 py-s2 resize-y"
            {...form.register('description')}
          />
        </div>

        <div className="grid sm:grid-cols-2 gap-s4">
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
          <SelectField label="סטטוס" {...form.register('status')}>
            {TASK_STATUSES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </SelectField>
        </div>

        <fieldset className="grid gap-s3 border border-divider rounded-lg p-s4 m-0">
          <legend className="font-bold px-s1">{recurring ? 'מתי (משימה חוזרת)' : 'תאריך יעד (עד מתי)'}</legend>
          <div className="grid grid-cols-2 gap-s3">
            <TextField
              label={recurring ? (isOccurrence ? 'תאריך המופע' : 'תאריך התחלה') : 'תאריך'}
              type="date"
              error={errors.dueDate?.message}
              {...form.register('dueDate')}
            />
            <TextField label="שעה (אופציונלי)" type="time" error={errors.dueTime?.message} {...form.register('dueTime')} />
          </div>
          {recurring && durationField}
        </fieldset>

        {!recurring && (
          <fieldset className="grid gap-s3 border border-divider rounded-lg p-s4 m-0">
            <legend className="font-bold px-s1">מועד ביצוע (מתי לעשות)</legend>
            <p className="m-0 text-sm text-secondary">שינוי מועד הביצוע לא משנה את תאריך היעד.</p>
            <div className="grid grid-cols-2 gap-s3">
              <TextField label="תאריך" type="date" error={errors.scheduledDate?.message} {...form.register('scheduledDate')} />
              <TextField label="שעה" type="time" error={errors.scheduledTime?.message} {...form.register('scheduledTime')} />
            </div>
            {durationField}
          </fieldset>
        )}

        {!isSubtask &&
          (isOccurrence && ruleQuery.isPending ? (
            <Loading label="טוען את פרטי החזרתיות…" />
          ) : (
            <RecurrenceSection
              value={recurrence}
              onChange={(next) => {
                if (next.frequency && !recurrence.frequency) {
                  // A recurring task gets its dates from the series (scheduling arrives with the calendar).
                  form.setValue('scheduledDate', '');
                  form.setValue('scheduledTime', '');
                  if (!form.getValues('dueDate')) form.setValue('dueDate', today);
                }
                setRecurrence(next);
              }}
              start={dueDate}
              errors={recErrors}
              lockedNote={lockedNote}
            />
          ))}

        <div className="grid grid-cols-2 gap-s4">
          {levelSelect('urgency', 'דחיפות')}
          {levelSelect('importance', 'חשיבות')}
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
          <Button type="submit" variant="primary" loading={isSubmitting}>
            שמירה
          </Button>
          <Link to={backTo} className={buttonClasses('outline')}>
            ביטול
          </Link>
          {task && (
            <Button variant="danger" className="ms-auto" loading={m.remove.isPending || m.recurrenceStop.isPending} onClick={() => void remove()}>
              מחיקה
            </Button>
          )}
        </div>
      </form>

      {task && !isSubtask && <SubtasksSection parent={task} tz={tz} />}
      {task && <DependenciesSection task={task} today={today} />}

      <ChoiceDialog
        open={pending?.kind === 'scope'}
        title="על מה לשמור את השינויים?"
        busy={busy}
        choices={[
          ...(pending?.kind === 'scope' && pending.ruleChanged ? [] : [{ id: 'this', label: 'רק המופע הזה' }]),
          { id: 'future', label: 'המופע הזה וכל הבאים' },
        ]}
        onChoose={(c) => void chooseScope(c)}
        onCancel={() => setPending(null)}
      >
        <p className="m-0">
          {pending?.kind === 'scope' && pending.ruleChanged
            ? 'שינוי בהגדרות החזרתיות חל על המופע הזה ועל כל המופעים הבאים. '
            : ''}
          מופעים קודמים, מופעים שהושלמו ומופעים שנערכו בנפרד לא ישתנו.
        </p>
      </ChoiceDialog>

      <ConfirmDialog
        open={pending?.kind === 'stop'}
        title="להפסיק את החזרתיות?"
        confirmLabel="להפסיק מהמופע הבא"
        busy={busy}
        onConfirm={() => void chooseScope('stop')}
        onCancel={() => setPending(null)}
      >
        <p className="m-0">המופע הזה יישמר. המופעים הבאים שעוד לא הושלמו יעברו לסל המחזור, ולא ייווצרו מופעים חדשים.</p>
      </ConfirmDialog>

      <ChoiceDialog
        open={pending?.kind === 'delete-scope'}
        title="מה למחוק?"
        busy={busy}
        choices={[
          { id: 'this', label: 'רק המופע הזה' },
          { id: 'future', label: 'המופע הזה וכל הבאים', danger: true },
        ]}
        onChoose={(c) => void chooseDelete(c)}
        onCancel={() => setPending(null)}
      >
        <p className="m-0">מופעים שכבר הושלמו לא יימחקו.</p>
      </ChoiceDialog>

      <ConfirmDialog
        open={pending?.kind === 'dependents'}
        title="למחוק משימה שמשימות אחרות ממתינות לה?"
        confirmLabel="מחיקה והסרת התלות"
        danger
        busy={busy}
        onConfirm={() => {
          if (pending?.kind !== 'dependents') return;
          const retry = pending.retry;
          setBusy(true);
          retry()
            .catch((e: unknown) => {
              setPending(null);
              fail(e);
            })
            .finally(() => setBusy(false));
        }}
        onCancel={() => setPending(null)}
      >
        <p className="m-0">
          {pending?.kind === 'dependents' ? dependentsText(pending.count) : ''} אם ממשיכים, היא תעבור לסל המחזור והתלות תוסר מהמשימות
          שממתינות לה.
        </p>
      </ConfirmDialog>
    </div>
  );
}
