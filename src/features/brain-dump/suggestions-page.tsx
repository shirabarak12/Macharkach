import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { Button, buttonClasses } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { TextField } from '@/components/ui/field';
import { ErrorNotice, InfoNotice, Loading, SuccessNotice } from '@/components/ui/status';
import { TextArea } from '@/components/ui/text-area';
import { useToast } from '@/components/ui/toast';
import { useCategories } from '@/features/categories/api';
import { CategoryBadge } from '@/features/categories/category-badge';
import { newTaskErrors, QuickTaskFields, type FieldErrors } from '@/features/tasks/quick-fields';
import { useToday } from '@/features/tasks/use-today';
import { useUnsaved } from '@/features/tasks/use-unsaved';
import { NOTE_MAX, savedText, suggestionToForm, type BrainDump, type Suggestion } from '@shared/brain-dump';
import { classifyTaskError, formToFields, LEVELS, TASK_ERROR_TEXT, type TaskForm } from '@shared/tasks';
import { useDump, useDumpMutations } from './api';
import { useExtract } from './use-extract';

function BackToDump() {
  return (
    <Link to="/brain-dump" className="inline-flex items-center gap-s1 min-h-touch no-underline text-text font-bold w-fit">
      <ChevronRight className="size-5" aria-hidden={true} />
      חזרה ל״תעשה לי סדר״
    </Link>
  );
}

/** /brain-dump/:id. The suggestions wait here; only what is chosen and approved is saved. */
export function SuggestionsPage() {
  const { id = '' } = useParams();
  const dump = useDump(id);
  return (
    <div className="grid gap-s5 max-w-[640px]">
      <BackToDump />
      <h1 className="text-title">ההצעות</h1>
      {dump.isPending ? (
        <Loading />
      ) : dump.isError ? (
        <ErrorNotice onRetry={() => void dump.refetch()}>לא הצלחנו לטעון את ההצעות.</ErrorNotice>
      ) : dump.data ? (
        <Review key={dump.data.id} dump={dump.data} />
      ) : (
        <ErrorNotice>ההצעות לא נמצאו. ייתכן שנמחקו מההיסטוריה.</ErrorNotice>
      )}
    </div>
  );
}

type Row = { kind: Suggestion['kind']; chosen: boolean; editing: boolean; form: TaskForm };
const toRow = (s: Suggestion): Row => ({ kind: s.kind, chosen: !s.duplicate, editing: false, form: suggestionToForm(s) });

function Review({ dump }: { dump: BrainDump }) {
  const { tz, today } = useToday();
  const { approve } = useDumpMutations();
  const toast = useToast();
  const { items, questions } = dump.suggestions;
  const [rows, setRows] = useState(() => items.map(toRow));
  const [errors, setErrors] = useState<Record<number, FieldErrors>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [edited, setEdited] = useState(false);

  const update = (index: number, change: Partial<Row>) => setRows((all) => all.map((r, i) => (i === index ? { ...r, ...change } : r)));
  const edit = (index: number, change: Partial<TaskForm>) => {
    setEdited(true);
    setRows((all) => all.map((r, i) => (i === index ? { ...r, form: { ...r.form, ...change } } : r)));
  };
  const chosen = rows.flatMap((row, index) => (row.chosen && !dump.saved.includes(index) ? [{ ...row, index }] : []));
  const left = items.length - dump.saved.length;

  const save = async () => {
    setFailure(null);
    if (!chosen.length) return setFailure('לא נבחרה אף הצעה. אפשר לסמן לפחות אחת.');
    const found: Record<number, FieldErrors> = {};
    for (const r of chosen) {
      const e: FieldErrors = r.kind === 'task' ? newTaskErrors(r.form, today) : r.form.title.trim() ? {} : { title: 'הפתק ריק' };
      if (Object.keys(e).length) found[r.index] = e;
    }
    setErrors(found);
    if (Object.keys(found).length) {
      setRows((all) => all.map((r, i) => (found[i] ? { ...r, editing: true } : r)));
      return setFailure('באחת ההצעות יש פרט שצריך לתקן. עוד לא נשמר כלום.');
    }
    try {
      await approve.mutateAsync({
        id: dump.id,
        items: chosen.map((r) => (r.kind === 'task' ? { index: r.index, task: formToFields(r.form, tz) } : { index: r.index, note: r.form.title })),
      });
      const tasks = chosen.filter((r) => r.kind === 'task').length;
      setEdited(false);
      toast.show({ text: savedText(tasks, chosen.length - tasks) });
    } catch (e) {
      const kind = classifyTaskError(e);
      setFailure(kind === 'conflict' ? 'חלק מההצעות כבר נשמרו בחלון אחר. הרשימה התעדכנה, ואפשר לאשר שוב.' : kind === 'not_found' ? 'משהו השתנה בינתיים, למשל קטגוריה שנמחקה. כדאי לבדוק את ההצעות ולנסות שוב.' : TASK_ERROR_TEXT[kind]);
    }
  };
  const unsaved = useUnsaved(edited, () => void save(), 'suggestions');

  return (
    <>
      <details className="bg-panel border border-divider rounded-lg px-s4 py-s2">
        <summary className="cursor-pointer font-bold min-h-touch flex items-center">מה שכתבתי</summary>
        <p className="m-0 pb-s2 whitespace-pre-wrap break-words">{dump.body}</p>
        {dump.answers.map((a) => (
          <p key={a.question} className="m-0 pb-s2 break-words">
            <span className="text-secondary">{a.question}</span> {a.answer}
          </p>
        ))}
      </details>

      {questions.length > 0 && !dump.saved.length && <Questions dump={dump} questions={questions} />}

      {items.length === 0 ? (
        <InfoNotice>{questions.length ? 'צריך עוד קצת פרטים כדי להציע משימות.' : 'לא נמצאו בטקסט משימות או מחשבות לשמור. אפשר לחזור ולכתוב קצת יותר.'}</InfoNotice>
      ) : (
        <form
          noValidate
          className="grid gap-s4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {left > 0 && <InfoNotice>הצעות AI, אפשר לערוך לפני שמירה. ה-AI יכול לטעות, ושום דבר לא נשמר עד האישור.</InfoNotice>}
          <ul className="list-none m-0 p-0 grid gap-s3" data-testid="suggestions">
            {items.map((s, index) => {
              const row = rows[index];
              return row ? (
                <SuggestionCard
                  key={index}
                  suggestion={s}
                  row={row}
                  saved={dump.saved.includes(index)}
                  errors={errors[index] ?? {}}
                  today={today}
                  onChoose={(on) => update(index, { chosen: on })}
                  onEditing={(on) => update(index, { editing: on })}
                  onEdit={(change) => edit(index, change)}
                  onKind={(kind) => {
                    setEdited(true);
                    update(index, { kind });
                  }}
                />
              ) : null;
            })}
          </ul>
          {failure && <ErrorNotice>{failure}</ErrorNotice>}
          {left > 0 ? (
            <Button type="submit" variant="primary" loading={approve.isPending}>
              אישור ושמירה ({chosen.length})
            </Button>
          ) : (
            <SuccessNotice>כל ההצעות נשמרו.</SuccessNotice>
          )}
          {dump.saved.length > 0 && (
            <div className="flex flex-wrap gap-s2">
              <Link to="/tasks" className={buttonClasses('outline')}>
                למשימות
              </Link>
              <Link to="/notes" className={buttonClasses('outline')}>
                לפתקים
              </Link>
            </div>
          )}
        </form>
      )}
      {unsaved.dialog}
    </>
  );
}

type CardProps = {
  suggestion: Suggestion;
  row: Row;
  saved: boolean;
  errors: FieldErrors;
  today: string;
  onChoose: (on: boolean) => void;
  onEditing: (on: boolean) => void;
  onEdit: (change: Partial<TaskForm>) => void;
  onKind: (kind: Row['kind']) => void;
};

function SuggestionCard({ suggestion, row, saved, errors, today, onChoose, onEditing, onEdit, onKind }: CardProps) {
  const categories = useCategories();
  const { form, kind } = row;
  const category = categories.data?.find((c) => c.id === form.categoryId);
  const day = (value: string, time: string) => {
    const [, m, d] = value.split('-');
    return `${value === today ? 'היום' : `${Number(d)}.${Number(m)}`}${time && ` ${time}`}`;
  };
  const name = form.title || 'ללא שם';
  return (
    <li>
      <Card className="grid gap-s2">
        <div className="flex items-start gap-s2">
          {saved ? (
            <span className="grid place-items-center size-touch shrink-0 text-success font-bold" aria-hidden="true">
              ✓
            </span>
          ) : (
            <label className="grid place-items-center size-touch shrink-0 cursor-pointer">
              <input type="checkbox" checked={row.chosen} onChange={(e) => onChoose(e.target.checked)} aria-label={`לשמור: ${name}`} />
            </label>
          )}
          <div className="flex-1 min-w-0 grid gap-s1 py-s2">
            <p className="m-0 break-words whitespace-pre-wrap font-bold">{name}</p>
            <div className="flex flex-wrap items-center gap-s2 text-xs text-secondary">
              <span className="font-bold text-text">{kind === 'task' ? 'משימה' : 'פתק'}</span>
              {saved && <span>נשמר</span>}
              {kind === 'task' && (
                <>
                  {category && <CategoryBadge category={category} />}
                  {form.scheduledDate && <span>{day(form.scheduledDate, form.scheduledTime)}</span>}
                  {form.dueDate && <span>עד {day(form.dueDate, form.dueTime)}</span>}
                  {form.urgency && <span>דחיפות {LEVELS.find((l) => l.id === form.urgency)?.label}</span>}
                </>
              )}
            </div>
            <p className="m-0 text-sm text-secondary break-words">מתוך מה שכתבתי: ״{suggestion.quote}״</p>
          </div>
        </div>
        {!saved && suggestion.duplicate && kind === 'task' && (
          <p className="m-0 rounded-sm pastel bg-butter p-s2 text-sm">
            נראה שכבר יש משימה כזאת: <Link to={`/tasks/${suggestion.duplicate.id}`}>{suggestion.duplicate.title}</Link>. לכן היא לא סומנה.
          </p>
        )}
        {!saved && (
          <div className="flex flex-wrap gap-s2">
            <Button aria-expanded={row.editing} aria-label={`${row.editing ? 'סגירת העריכה' : 'עריכה'}: ${name}`} onClick={() => onEditing(!row.editing)}>
              {row.editing ? 'סגירת העריכה' : 'עריכה'}
            </Button>
            <Button variant="ghost" aria-label={`${kind === 'task' ? 'להפוך לפתק' : 'להפוך למשימה'}: ${name}`} onClick={() => onKind(kind === 'task' ? 'note' : 'task')}>
              {kind === 'task' ? 'להפוך לפתק' : 'להפוך למשימה'}
            </Button>
          </div>
        )}
        {!saved &&
          row.editing &&
          (kind === 'task' ? (
            <QuickTaskFields form={form} errors={errors} today={today} onChange={onEdit} />
          ) : (
            <TextArea label="הפתק" rows={3} maxLength={NOTE_MAX} value={form.title} error={errors.title} onChange={(e) => onEdit({ title: e.target.value })} />
          ))}
      </Card>
    </li>
  );
}

/** Answers go back to the AI with the same text. Not answering is fine: the suggestions stay as they are. */
function Questions({ dump, questions }: { dump: BrainDump; questions: string[] }) {
  const navigate = useNavigate();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const extract = useExtract((next) => navigate(`/brain-dump/${next.id}`, { replace: true }));
  const given = questions.flatMap((question) => {
    const answer = answers[question]?.trim();
    return answer ? [{ question, answer }] : [];
  });
  return (
    <Card tone="lavender">
      <form
        className="grid gap-s3"
        onSubmit={(e) => {
          e.preventDefault();
          if (given.length) void extract.start({ body: dump.body, answers: [...dump.answers, ...given], replaces: dump.id });
        }}
      >
        <h2 className="text-card font-bold">שאלות קצרות כדי לדייק</h2>
        <p className="m-0 text-sm">לא חובה לענות. אחרי תשובה מתקבלת רשימה חדשה במקום הרשימה הזאת.</p>
        {questions.map((q) => (
          <TextField key={q} label={q} maxLength={500} value={answers[q] ?? ''} onChange={(e) => setAnswers({ ...answers, [q]: e.target.value })} />
        ))}
        {extract.error && <ErrorNotice>{extract.error}</ErrorNotice>}
        {extract.busy ? (
          <div className="flex items-center gap-s2" role="status">
            <span className="spinner" aria-hidden="true" />
            <span>ה-AI מעדכן את ההצעות…</span>
            <Button onClick={extract.cancel}>ביטול</Button>
          </div>
        ) : (
          <Button type="submit" className="w-fit" disabled={!given.length}>
            עדכון ההצעות
          </Button>
        )}
      </form>
    </Card>
  );
}
