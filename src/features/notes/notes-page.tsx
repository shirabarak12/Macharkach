import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Trash } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { TextField } from '@/components/ui/field';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { TextArea } from '@/components/ui/text-area';
import { useToast } from '@/components/ui/toast';
import { newTaskErrors, QuickTaskFields, type FieldErrors } from '@/features/tasks/quick-fields';
import { useToday } from '@/features/tasks/use-today';
import { useUnsaved } from '@/features/tasks/use-unsaved';
import { NOTE_MAX, noteToForm } from '@shared/brain-dump';
import { classifyTaskError, formToFields, TASK_ERROR_TEXT, type TaskErrorKind } from '@shared/tasks';
import { useNoteMutations, useNotes, type Note } from './api';

const ERROR_TEXT: Record<TaskErrorKind, string> = {
  ...TASK_ERROR_TEXT,
  conflict: 'הפתק השתנה בחלון או במכשיר אחר. השינוי שנכתב כאן לא נשמר. אפשר להעתיק אותו, לבטל, ולערוך את הגרסה העדכנית.',
  not_found: 'הפתק לא נמצא. ייתכן שנמחק.',
};

/** /notes: private thoughts. They never appear in the calendar or in a group (PRD FR06). */
export function NotesPage() {
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  const list = useNotes(query, false);
  const notes = list.data?.pages.flat() ?? [];
  const [open, setOpen] = useState<{ id: string; mode: 'edit' | 'task' } | null>(null);
  const [dirty, setDirty] = useState({ new: false, edit: false });
  const area = useRef<HTMLDivElement>(null);
  // One question for the whole screen, also when a new note and a changed one are both open.
  const saveAll = () => area.current?.querySelectorAll<HTMLFormElement>('form[data-dirty=true]').forEach((f) => f.requestSubmit());
  const unsaved = useUnsaved(dirty.new || dirty.edit, saveAll, 'note');

  return (
    <div ref={area} className="grid gap-s5 max-w-[640px]">
      {unsaved.dialog}
      <Link to="/brain-dump" className="inline-flex items-center gap-s1 min-h-touch no-underline text-text font-bold w-fit">
        <ChevronRight className="size-5" aria-hidden={true} />
        ל״תעשה לי סדר״
      </Link>
      <header className="grid gap-s1">
        <h1 className="text-title">הפתקים שלי</h1>
        <p className="m-0 text-secondary">מחשבות ורעיונות שהם לא משימה. רק בעל החשבון רואה אותם.</p>
      </header>
      <NewNote onDirty={(on) => setDirty((d) => ({ ...d, new: on }))} />
      <form
        role="search"
        className="flex gap-s2 items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(typed.trim());
        }}
      >
        <div className="flex-1">
          <TextField
            label="חיפוש בפתקים"
            type="search"
            maxLength={200}
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              if (!e.target.value) setQuery('');
            }}
          />
        </div>
        <Button type="submit">חיפוש</Button>
      </form>
      {list.isPending ? (
        <Loading label="טוען פתקים…" />
      ) : list.isError ? (
        <ErrorNotice onRetry={() => void list.refetch()}>לא הצלחנו לטעון את הפתקים.</ErrorNotice>
      ) : notes.length === 0 ? (
        <p className="bg-panel border border-divider rounded-lg p-s6 text-center m-0">{query ? 'לא נמצאו פתקים שמתאימים לחיפוש.' : 'אין עדיין פתקים.'}</p>
      ) : (
        <ul className="list-none m-0 p-0 grid gap-s3" data-testid="notes">
          {notes.map((n) => (
            <li key={n.id}>
              <Card className="grid gap-s3">
                {open?.id === n.id && open.mode === 'edit' ? (
                  <EditNote note={n} onDirty={(on) => setDirty((d) => ({ ...d, edit: on }))} onClose={() => setOpen(null)} />
                ) : (
                  <NoteView note={n} open={open?.id === n.id} onOpen={(mode) => setOpen({ id: n.id, mode })} />
                )}
                {open?.id === n.id && open.mode === 'task' && <NoteToTask note={n} onClose={() => setOpen(null)} />}
              </Card>
            </li>
          ))}
        </ul>
      )}
      {list.hasNextPage && (
        <Button loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          טעינת פתקים נוספים
        </Button>
      )}
      <Link to="/notes/trash" className="inline-flex items-center gap-s2 min-h-touch w-fit">
        <Trash className="size-5" aria-hidden={true} />
        פתקים שנמחקו
      </Link>
    </div>
  );
}

/** Tells the screen that there is something to lose, and that there is not once the form is gone. */
function useDirty(dirty: boolean, onDirty: (on: boolean) => void) {
  const report = useRef(onDirty);
  useEffect(() => {
    const tell = report.current;
    tell(dirty);
    return () => tell(false);
  }, [dirty]);
}

function NewNote({ onDirty }: { onDirty: (on: boolean) => void }) {
  const { save } = useNoteMutations();
  const toast = useToast();
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    if (!body.trim()) return setError('הפתק ריק');
    setError(null);
    save.mutate(
      { id: null, body, expectedVersion: null },
      {
        onSuccess: () => {
          setBody('');
          toast.show({ text: 'הפתק נשמר.' });
        },
        onError: (e) => setError(ERROR_TEXT[classifyTaskError(e)]),
      },
    );
  };
  const dirty = Boolean(body.trim());
  useDirty(dirty, onDirty);
  return (
    <form
      noValidate
      data-dirty={dirty}
      className="grid gap-s2"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <TextArea label="פתק חדש" rows={3} maxLength={NOTE_MAX} value={body} error={error ?? undefined} onChange={(e) => setBody(e.target.value)} />
      <Button type="submit" variant="primary" className="w-fit" loading={save.isPending}>
        שמירת הפתק
      </Button>
    </form>
  );
}

function NoteView({ note, open, onOpen }: { note: Note; open: boolean; onOpen: (mode: 'edit' | 'task') => void }) {
  const { remove, restore } = useNoteMutations();
  const toast = useToast();
  const name = note.body.slice(0, 40);
  const failed = (e: unknown) => toast.show({ text: ERROR_TEXT[classifyTaskError(e)] });
  const del = () =>
    remove.mutate(note, {
      onSuccess: () =>
        toast.show({ text: 'הפתק נמחק.', actionLabel: 'ביטול', onAction: () => restore.mutate(note.id, { onError: failed }) }),
      onError: failed,
    });
  return (
    <>
      <p className="m-0 whitespace-pre-wrap break-words">{note.body}</p>
      {!open && (
        <div className="flex flex-wrap gap-s2">
          <Button aria-label={`עריכה: ${name}`} onClick={() => onOpen('edit')}>
            עריכה
          </Button>
          <Button aria-label={`להפוך למשימה: ${name}`} onClick={() => onOpen('task')}>
            להפוך למשימה
          </Button>
          <Button variant="danger" aria-label={`מחיקה: ${name}`} disabled={remove.isPending} onClick={del}>
            מחיקה
          </Button>
        </div>
      )}
    </>
  );
}

function EditNote({ note, onDirty, onClose }: { note: Note; onDirty: (on: boolean) => void; onClose: () => void }) {
  const { save } = useNoteMutations();
  // The version this edit started from: a change made elsewhere is a conflict, not a silent overwrite.
  const [start] = useState(note);
  const [body, setBody] = useState(note.body);
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    if (!body.trim()) return setError('הפתק ריק');
    setError(null);
    save.mutate({ id: start.id, body, expectedVersion: start.version }, { onSuccess: onClose, onError: (e) => setError(ERROR_TEXT[classifyTaskError(e)]) });
  };
  const dirty = body !== start.body;
  useDirty(dirty, onDirty);
  return (
    <form
      noValidate
      data-dirty={dirty}
      className="grid gap-s2"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <TextArea label="עריכת הפתק" rows={4} autoFocus maxLength={NOTE_MAX} value={body} error={error ?? undefined} onChange={(e) => setBody(e.target.value)} />
      <div className="flex flex-wrap gap-s2">
        <Button type="submit" variant="primary" loading={save.isPending}>
          שמירה
        </Button>
        <Button onClick={onClose}>ביטול</Button>
      </div>
    </form>
  );
}

/** The note becomes a task only after this form is approved; then it moves to the deleted notes. */
function NoteToTask({ note, onClose }: { note: Note; onClose: () => void }) {
  const { tz, today } = useToday();
  const { toTask } = useNoteMutations();
  const toast = useToast();
  const [form, setForm] = useState(() => noteToForm(note.body));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found = newTaskErrors(form, today);
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length) return;
    // A promise and not callbacks: the note may leave the list, with this form, before the message is shown.
    toTask.mutateAsync({ note, fields: formToFields(form, tz) }).then(
      () => toast.show({ text: 'הפתק הפך למשימה.' }),
      (err: unknown) => setFailure(ERROR_TEXT[classifyTaskError(err)]),
    );
  };
  return (
    <form noValidate aria-label="הפיכת הפתק למשימה" className="grid gap-s3 border-t border-divider pt-s3" onSubmit={submit}>
      <QuickTaskFields form={form} errors={errors} today={today} onChange={(change) => setForm({ ...form, ...change })} />
      {failure && <ErrorNotice>{failure}</ErrorNotice>}
      <div className="flex flex-wrap gap-s2">
        <Button type="submit" variant="primary" loading={toTask.isPending}>
          הוספה למשימות
        </Button>
        <Button onClick={onClose}>ביטול</Button>
      </div>
    </form>
  );
}

/** /notes/trash: 30 days, as for tasks. */
export function NotesTrashPage() {
  const list = useNotes('', true);
  const { restore } = useNoteMutations();
  const toast = useToast();
  const notes = list.data?.pages.flat() ?? [];
  return (
    <div className="grid gap-s5 max-w-[640px]">
      <Link to="/notes" className="inline-flex items-center gap-s1 min-h-touch no-underline text-text font-bold w-fit">
        <ChevronRight className="size-5" aria-hidden={true} />
        חזרה לפתקים
      </Link>
      <header className="grid gap-s1">
        <h1 className="text-title">פתקים שנמחקו</h1>
        <p className="m-0 text-secondary">גם פתקים שהפכו למשימות נמצאים כאן. אחרי 30 יום הם נמחקים לצמיתות.</p>
      </header>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorNotice onRetry={() => void list.refetch()}>לא הצלחנו לטעון את הפתקים שנמחקו.</ErrorNotice>
      ) : notes.length === 0 ? (
        <p className="bg-panel border border-divider rounded-lg p-s6 text-center m-0">אין פתקים שנמחקו.</p>
      ) : (
        <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg" data-testid="notes-trash">
          {notes.map((n) => (
            <li key={n.id} className="flex items-center gap-s3 px-s4 py-s2 border-b border-divider last:border-b-0">
              <p className="m-0 flex-1 min-w-0 whitespace-pre-wrap break-words">{n.body}</p>
              <Button
                aria-label={`שחזור: ${n.body.slice(0, 40)}`}
                disabled={restore.isPending}
                onClick={() =>
                  restore.mutate(n.id, {
                    onSuccess: () => toast.show({ text: 'הפתק שוחזר.' }),
                    onError: (e) => toast.show({ text: ERROR_TEXT[classifyTaskError(e)] }),
                  })
                }
              >
                שחזור
              </Button>
            </li>
          ))}
        </ul>
      )}
      {list.hasNextPage && (
        <Button loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          טעינת פתקים נוספים
        </Button>
      )}
    </div>
  );
}
