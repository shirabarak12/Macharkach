import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Button, buttonClasses } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { SelectField } from '@/components/ui/select';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { useCategories } from '@/features/categories/api';
import type { Task } from '@/lib/types';
import { cn } from '@/lib/cn';
import {
  LEVELS,
  TASK_ERROR_TEXT,
  TASK_STATUSES,
  classifyTaskError,
  emptyTaskForm,
  formToFields,
  hasDetails,
  taskFormSchema,
  taskToForm,
  type TaskErrorKind,
  type TaskForm,
} from '@shared/tasks';
import { useTask, useTaskMutations } from './api';
import { useToday } from './use-today';

const DETAIL_FIELDS = ['description', 'dueDate', 'dueTime', 'durationMinutes', 'urgency', 'status'] as const;

function BackToTasks() {
  return (
    <Link to="/tasks" className="inline-flex items-center gap-s1 min-h-touch no-underline text-text font-bold w-fit">
      <ChevronRight className="size-5" aria-hidden={true} />
      חזרה למשימות
    </Link>
  );
}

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
  const { tz } = useToday();
  const categories = useCategories();
  const m = useTaskMutations();
  const toast = useToast();
  const navigate = useNavigate();
  const [errorKind, setErrorKind] = useState<TaskErrorKind | null>(null);
  const latest = useTask(task?.id);
  const [baseVersion, setBaseVersion] = useState<number | null>(task?.version ?? null);

  const initial = task ? taskToForm(task, tz) : emptyTaskForm;
  const form = useForm<TaskForm>({ resolver: zodResolver(taskFormSchema), defaultValues: initial });
  const [details, setDetails] = useState(() => hasDetails(initial));
  const { errors, isSubmitting } = form.formState;

  useEffect(() => {
    form.setFocus('title');
  }, [form]);

  const submitWith = (expectedVersion: number | null) =>
    form.handleSubmit(async (values) => {
    setErrorKind(null);
    try {
      await m.save.mutateAsync({
        id: task?.id ?? null,
        fields: formToFields(values, tz),
        expectedVersion,
      });
      toast.show({ text: task ? 'המשימה נשמרה.' : 'המשימה נוספה.' });
      navigate('/tasks');
    } catch (e) {
      setErrorKind(classifyTaskError(e));
    }
  }, (invalid) => {
    // A mistake inside the closed section must be seen.
    if (DETAIL_FIELDS.some((name) => invalid[name])) setDetails(true);
  });
  const onSubmit = submitWith(baseVersion);

  // Conflict: show what is on the server; the user decides. Nothing is overwritten silently.
  const loadLatest = async () => {
    const fresh = await latest.refetch();
    if (fresh.data) {
      setBaseVersion(fresh.data.version);
      const values = taskToForm(fresh.data, tz);
      form.reset(values);
      setDetails(hasDetails(values));
      setErrorKind(null);
      toast.show({ text: 'נטענה הגרסה העדכנית של המשימה.' });
    }
  };
  const keepMine = async () => {
    const fresh = await latest.refetch();
    if (fresh.data) {
      setBaseVersion(fresh.data.version);
      setErrorKind(null);
      await submitWith(fresh.data.version)();
    }
  };

  const remove = async () => {
    if (!task) return;
    try {
      await m.remove.mutateAsync({ ...task, version: baseVersion ?? task.version });
      toast.show({
        text: 'המשימה הועברה לסל המחזור.',
        actionLabel: 'ביטול',
        onAction: () => m.restore.mutate(task.id, { onSuccess: () => toast.show({ text: 'המשימה הוחזרה.' }) }),
      });
      navigate('/tasks');
    } catch (e) {
      setErrorKind(classifyTaskError(e));
    }
  };

  return (
    <div className="grid gap-s5 max-w-[640px]">
      <BackToTasks />
      <h1 className="text-title">{task ? 'פרטי משימה' : 'משימה חדשה'}</h1>
      <form noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-s4">
        <TextField label="שם המשימה" required maxLength={200} error={errors.title?.message} {...form.register('title')} />
        <fieldset className="border-0 p-0 m-0 min-w-0">
          <legend className="sr-only">מתי</legend>
          <div className="grid grid-cols-2 gap-s3">
            <TextField label="מתי" type="date" error={errors.scheduledDate?.message} {...form.register('scheduledDate')} />
            <TextField label="שעה (לא חובה)" type="time" error={errors.scheduledTime?.message} {...form.register('scheduledTime')} />
          </div>
        </fieldset>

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
              <TextField label="תאריך" type="date" error={errors.dueDate?.message} {...form.register('dueDate')} />
              <TextField label="שעה" type="time" error={errors.dueTime?.message} {...form.register('dueTime')} />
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
          <Link to="/tasks" className={buttonClasses('outline')}>
            ביטול
          </Link>
          {task && (
            <Button variant="danger" className="ms-auto" loading={m.remove.isPending} onClick={() => void remove()}>
              מחיקה
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
