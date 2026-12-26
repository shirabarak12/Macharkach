import { TextField } from '@/components/ui/field';
import { SelectField } from '@/components/ui/select';
import { useCategories } from '@/features/categories/api';
import { LEVELS, PAST_DATE_TEXT, emptyTaskForm, pastDates, taskFormSchema, type TaskForm } from '@shared/tasks';

export type FieldErrors = Partial<Record<keyof TaskForm, string>>;

/** The errors of a task that is about to be created. */
export function newTaskErrors(form: TaskForm, today: string): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of taskFormSchema.safeParse(form).error?.issues ?? []) errors[issue.path[0] as keyof TaskForm] ??= issue.message;
  for (const field of pastDates(form, emptyTaskForm, today)) errors[field] ??= PAST_DATE_TEXT;
  return errors;
}

type Props = { form: TaskForm; errors: FieldErrors; today: string; onChange: (change: Partial<TaskForm>) => void };

/** The main fields of a new task, for a suggestion or a note that becomes a task. */
export function QuickTaskFields({ form, errors, today, onChange }: Props) {
  const categories = useCategories();
  return (
    <div className="grid gap-s3">
      <TextField label="שם המשימה" required maxLength={200} value={form.title} error={errors.title} onChange={(e) => onChange({ title: e.target.value })} />
      <div className="grid grid-cols-2 gap-s3">
        <TextField label="מתי" type="date" min={today} value={form.scheduledDate} error={errors.scheduledDate} onChange={(e) => onChange({ scheduledDate: e.target.value })} />
        <TextField label="שעה" type="time" value={form.scheduledTime} error={errors.scheduledTime} onChange={(e) => onChange({ scheduledTime: e.target.value })} />
        <TextField label="חייב להסתיים עד" type="date" min={today} value={form.dueDate} error={errors.dueDate} onChange={(e) => onChange({ dueDate: e.target.value })} />
        <TextField label="עד שעה" type="time" value={form.dueTime} error={errors.dueTime} onChange={(e) => onChange({ dueTime: e.target.value })} />
        <SelectField label="קטגוריה" value={form.categoryId ?? ''} onChange={(e) => onChange({ categoryId: e.target.value || null })}>
          <option value="">ללא קטגוריה</option>
          {(categories.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="דחיפות"
          value={form.urgency ?? ''}
          onChange={(e) => onChange({ urgency: LEVELS.find((l) => String(l.id) === e.target.value)?.id ?? null })}
        >
          <option value="">לא נבחרה</option>
          {LEVELS.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </SelectField>
      </div>
    </div>
  );
}
