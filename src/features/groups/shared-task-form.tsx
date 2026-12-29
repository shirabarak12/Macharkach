import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/app/auth-context';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { SelectField } from '@/components/ui/select';
import { ErrorNotice } from '@/components/ui/status';
import { TextArea } from '@/components/ui/text-area';
import { useToast } from '@/components/ui/toast';
import { useToday } from '@/features/tasks/use-today';
import { NO_NAME, sharedFormSchema, type GroupDetails, type SharedForm, type SharedTask } from '@shared/groups';
import { PAST_DATE_TEXT, classifyTaskError } from '@shared/tasks';
import { useGroupMutations } from './api';
import { sharedErrorText } from './shared-text';

type Props = { task: SharedTask; group: GroupDetails; onClose: () => void; onDirty: (on: boolean) => void };
type Errors = Partial<Record<keyof SharedForm, string>>;

const toForm = (t: SharedTask): SharedForm => ({ listId: t.list_id, title: t.title, description: t.description ?? '', dueDate: t.due_date ?? '' });

export function SharedTaskForm({ task, group, onClose, onDirty }: Props) {
  const me = useAuth().session?.user.id ?? '';
  const { save } = useGroupMutations();
  const toast = useToast();
  const { today } = useToday();
  // What this form started from: a change by someone else meanwhile is a conflict, not a silent overwrite.
  const [start, setStart] = useState(task);
  const [form, setForm] = useState(() => toForm(task));
  const [assignee, setAssignee] = useState(task.assignee_id ?? '');
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<unknown>(null);
  const change = (part: Partial<SharedForm>) => setForm({ ...form, ...part });
  const conflict = failure !== null && classifyTaskError(failure) === 'conflict';

  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(start)) || assignee !== (start.assignee_id ?? '');
  const report = useRef(onDirty);
  useEffect(() => {
    const tell = report.current;
    tell(dirty);
    return () => tell(false);
  }, [dirty]);

  const submit = async () => {
    const parsed = sharedFormSchema.safeParse(form);
    const found: Errors = {};
    if (!parsed.success) for (const i of parsed.error.issues) found[i.path[0] as keyof SharedForm] ??= i.message;
    if (form.dueDate && form.dueDate < today && form.dueDate !== start.due_date) found.dueDate = PAST_DATE_TEXT;
    setErrors(found);
    setFailure(null);
    if (!parsed.success || Object.keys(found).length) return;
    const changed = assignee !== (start.assignee_id ?? '');
    try {
      await save.mutateAsync({ id: start.id, fields: parsed.data, version: start.version, ...(changed && { assignee: assignee || null }) });
      const asked = changed && assignee && assignee !== me;
      toast.show({ text: asked ? 'המשימה נשמרה, והבקשה נשלחה לאישור.' : 'המשימה נשמרה.' });
      onClose();
    } catch (e) {
      setFailure(e);
    }
  };

  return (
    <form
      noValidate
      data-dirty={dirty}
      aria-label={`עריכה: ${start.title}`}
      className="grid gap-s3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <TextField label="שם המשימה" required autoFocus maxLength={200} value={form.title} error={errors.title} onChange={(e) => change({ title: e.target.value })} />
      <SelectField label="אחראי" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
        <option value="">בלי אחראי</option>
        {group.people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.id === me ? 'אני' : (p.name ?? NO_NAME)}
          </option>
        ))}
      </SelectField>
      {assignee && assignee !== me && assignee !== start.assignee_id && <p className="m-0 text-sm text-secondary">המשימה תעבור רק אחרי אישור.</p>}
      <TextField label="חייב להסתיים עד" type="date" min={today} value={form.dueDate} error={errors.dueDate} onChange={(e) => change({ dueDate: e.target.value })} />
      <TextArea label="תיאור" rows={3} maxLength={5000} value={form.description} error={errors.description} onChange={(e) => change({ description: e.target.value })} />
      {group.lists.length > 1 && (
        <SelectField label="רשימה" value={form.listId} onChange={(e) => change({ listId: e.target.value })}>
          {group.lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </SelectField>
      )}
      {failure !== null && (
        <ErrorNotice>
          {conflict ? 'מישהו מהקבוצה שינה את המשימה בזמן העריכה. השינויים שנכתבו כאן עוד לא נשמרו.' : sharedErrorText(failure)}
          {conflict && task.version !== start.version && (
            <span className="flex flex-wrap gap-s2 mt-s2">
              <Button
                onClick={() => {
                  setStart(task);
                  setForm(toForm(task));
                  setAssignee(task.assignee_id ?? '');
                  setFailure(null);
                }}
              >
                טעינת הגרסה העדכנית
              </Button>
            </span>
          )}
        </ErrorNotice>
      )}
      <div className="flex flex-wrap gap-s2">
        <Button type="submit" variant="primary" loading={save.isPending}>
          שמירה
        </Button>
        <Button onClick={onClose}>ביטול</Button>
      </div>
    </form>
  );
}
