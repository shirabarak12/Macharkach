import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronRight, Copy, LogOut } from 'lucide-react';
import { useAuth } from '@/app/auth-context';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { ErrorNotice, InfoNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { useToday } from '@/features/tasks/use-today';
import { useUnsaved } from '@/features/tasks/use-unsaved';
import { groupNameSchema, inviteLink, listNameSchema, momentText, nextInLine, NO_NAME, sharedFormSchema, type GroupDetails, type SharedTask } from '@shared/groups';
import type { z } from 'zod';
import { useGroup, useGroupMutations } from './api';
import { SharedTaskItem } from './shared-task-item';
import { personName, sharedErrorText } from './shared-text';

/** S12: the lists of one group, its people and its invitations. */
export function GroupPage() {
  const { id = '' } = useParams();
  const group = useGroup(id);
  return (
    <div className="grid gap-s5 max-w-[640px]">
      <Link to="/groups" className="inline-flex items-center gap-s1 min-h-touch no-underline text-text font-bold w-fit">
        <ChevronRight className="size-5" aria-hidden={true} />
        לכל הקבוצות
      </Link>
      {group.isPending ? (
        <Loading label="טוען את הקבוצה…" />
      ) : group.data ? (
        <Group group={group.data} />
      ) : group.isError ? (
        <ErrorNotice onRetry={() => void group.refetch()}>לא הצלחנו לטעון את הקבוצה.</ErrorNotice>
      ) : (
        <InfoNotice>הקבוצה לא נמצאה. ייתכן שנסגרה, או שהיא כבר לא אצלך.</InfoNotice>
      )}
    </div>
  );
}

function Group({ group }: { group: GroupDetails }) {
  const me = useAuth().session?.user.id ?? '';
  const m = useGroupMutations();
  const toast = useToast();
  const navigate = useNavigate();
  const area = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<SharedTask | null>(null);
  const [dirty, setDirty] = useState<ReadonlySet<string>>(new Set());
  const [leaving, setLeaving] = useState(false);
  const mark = (key: string) => (on: boolean) =>
    setDirty((old) => {
      const next = new Set(old);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const saveAll = () => area.current?.querySelectorAll<HTMLFormElement>('form[data-dirty=true]').forEach((f) => f.requestSubmit());
  const unsaved = useUnsaved(dirty.size > 0, saveAll);
  // What is being written does not disappear when someone else deletes the task meanwhile.
  const all = editing && !group.tasks.some((t) => t.id === editing.id) ? [...group.tasks, editing] : group.tasks;
  const last = group.people.length === 1;
  const next = nextInLine(group.people, me)?.name ?? 'הבא בתור';
  const passing = group.tasks.some((t) => t.assignee_id === me && !t.completed_at);
  const leave = () =>
    m.leave.mutateAsync(group.id).then(
      () => {
        unsaved.release();
        toast.show({ text: last ? 'הקבוצה נסגרה.' : 'העזיבה הושלמה.' });
        void navigate('/groups');
      },
      (e: unknown) => {
        setLeaving(false);
        toast.show({ text: sharedErrorText(e) });
      },
    );

  return (
    <div ref={area} className="grid gap-s6">
      {unsaved.dialog}
      <header className="grid gap-s2">
        <h1 className="text-title break-words">{group.name}</h1>
        <p className="m-0 text-secondary" data-testid="people">
          {group.people.map((p) => (p.id === me ? `${p.name ?? NO_NAME} (אני)` : (p.name ?? NO_NAME))).join(', ')}
        </p>
      </header>

      {group.lists.map((list) => {
        const tasks = all.filter((t) => t.list_id === list.id);
        // A task stays in its place while it is being edited, also when someone else has just completed it.
        const isOpen = (t: SharedTask) => !t.completed_at || t.id === editing?.id;
        const open = tasks.filter(isOpen);
        const done = tasks.filter((t) => !isOpen(t));
        const item = (t: SharedTask) => (
          <SharedTaskItem key={t.id} task={t} group={group} me={me} editing={editing?.id === t.id} onEdit={(on) => setEditing(on ? t : null)} onDirty={mark('edit')} />
        );
        return (
          <section key={list.id} aria-label={`רשימה: ${list.name}`} className="grid gap-s3">
            <h2 className="text-sub break-words">{list.name}</h2>
            <QuickAdd listId={list.id} listName={list.name} onDirty={mark(list.id)} />
            {open.length > 0 ? (
              <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg">{open.map(item)}</ul>
            ) : (
              <p className="m-0 bg-panel border border-divider rounded-lg p-s4 text-center">אין כאן משימות פתוחות.</p>
            )}
            {done.length > 0 && (
              <details>
                <summary className="min-h-touch flex items-center cursor-pointer w-fit">הושלמו ({done.length})</summary>
                <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg">{done.map(item)}</ul>
              </details>
            )}
          </section>
        );
      })}

      <Invitations group={group} />

      <section aria-labelledby="manage-title" className="grid gap-s3">
        <h2 id="manage-title" className="text-sub">
          ניהול הקבוצה
        </h2>
        <details>
          <summary className="min-h-touch flex items-center cursor-pointer w-fit">שמות ורשימות</summary>
          <div className="grid gap-s4 pt-s2">
            <NameForm label="רשימה חדשה" button="הוספת רשימה" schema={listNameSchema} onSave={(name) => m.addList.mutateAsync({ id: group.id, name })} />
            <NameForm label="שם הקבוצה" button="שמירת שם הקבוצה" schema={groupNameSchema} value={group.name} onSave={(name) => m.rename.mutateAsync({ id: group.id, name })} />
            {group.lists.map((l) => (
              <div key={l.id} className="grid gap-s2">
                <NameForm
                  label={`שם הרשימה ״${l.name}״`}
                  button="שמירת שם הרשימה"
                  schema={listNameSchema}
                  value={l.name}
                  onSave={(name) => m.renameList.mutateAsync({ id: group.id, listId: l.id, name })}
                />
                {group.lists.length > 1 && !group.tasks.some((t) => t.list_id === l.id) && (
                  <Button
                    variant="danger"
                    className="w-fit"
                    aria-label={`מחיקת הרשימה: ${l.name}`}
                    disabled={m.removeList.isPending}
                    onClick={() => m.removeList.mutate(l.id, { onError: (e) => toast.show({ text: sharedErrorText(e) }) })}
                  >
                    מחיקת הרשימה
                  </Button>
                )}
              </div>
            ))}
          </div>
        </details>
        {group.deleted.length > 0 && (
          <details>
            <summary className="min-h-touch flex items-center cursor-pointer w-fit">נמחקו ב-30 הימים האחרונים ({group.deleted.length})</summary>
            <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg">
              {group.deleted.map((t) => (
                <li key={t.id} className="flex items-center gap-s3 px-s4 py-s2 border-b border-divider last:border-b-0">
                  <span className="flex-1 min-w-0 break-words">{t.title}</span>
                  <Button aria-label={`שחזור: ${t.title}`} disabled={m.restore.isPending} onClick={() => m.restore.mutate(t.id, { onError: (e) => toast.show({ text: sharedErrorText(e) }) })}>
                    שחזור
                  </Button>
                </li>
              ))}
            </ul>
          </details>
        )}
        <Button variant="danger" className="w-fit" onClick={() => setLeaving(true)}>
          <LogOut className="size-5" aria-hidden={true} />
          עזיבת הקבוצה
        </Button>
      </section>

      <ConfirmDialog
        open={leaving}
        title={`לעזוב את ״${group.name}״?`}
        confirmLabel={last ? 'עזיבה וסגירת הקבוצה' : 'עזיבת הקבוצה'}
        danger
        busy={m.leave.isPending}
        onConfirm={() => void leave()}
        onCancel={() => setLeaving(false)}
      >
        <p className="m-0">
          {last
            ? 'אין בקבוצה עוד חברים, ולכן היא תיסגר והמשימות שלה יימחקו. אי אפשר לשחזר אותן.'
            : `הגישה נפסקת מיד, והמשימות נשארות בקבוצה.${passing ? ` המשימות הפתוחות שאצלך יעברו אוטומטית אל ${next}. התכנון, ההערות ותתי-המשימות שלך לא יעברו, ויימחקו.` : ''} חברי הקבוצה יקבלו על כך הודעה, וכדי לחזור צריך הזמנה חדשה.`}
        </p>
      </ConfirmDialog>
    </div>
  );
}

function QuickAdd({ listId, listName, onDirty }: { listId: string; listName: string; onDirty: (on: boolean) => void }) {
  const { save } = useGroupMutations();
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const change = (text: string) => {
    setTitle(text);
    onDirty(text.trim() !== '');
  };
  const submit = () => {
    const parsed = sharedFormSchema.safeParse({ listId, title, description: '', dueDate: '' });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? '');
    setError(null);
    save.mutateAsync({ id: null, fields: parsed.data, version: null }).then(
      () => change(''),
      (e: unknown) => setError(sharedErrorText(e)),
    );
  };
  return (
    <form
      noValidate
      data-dirty={title.trim() !== ''}
      className="flex gap-s2 items-end"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="flex-1 min-w-0">
        <TextField label={`משימה חדשה ב״${listName}״`} maxLength={200} value={title} error={error ?? undefined} onChange={(e) => change(e.target.value)} />
      </div>
      <Button type="submit" variant="primary" loading={save.isPending}>
        הוספה
      </Button>
    </form>
  );
}

type NameProps = { label: string; button: string; schema: z.ZodType<string>; value?: string; onSave: (name: string) => Promise<unknown> };

function NameForm({ label, button, schema, value = '', onSave }: NameProps) {
  const toast = useToast();
  const [name, setName] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const parsed = schema.safeParse(name);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? '');
    setError(null);
    setBusy(true);
    try {
      await onSave(parsed.data);
      if (!value) setName('');
      toast.show({ text: 'נשמר.' });
    } catch (e) {
      setError(sharedErrorText(e));
    }
    setBusy(false);
  };
  return (
    <form
      noValidate
      className="grid gap-s2"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <TextField label={label} maxLength={60} value={name} error={error ?? undefined} onChange={(e) => setName(e.target.value)} />
      <Button type="submit" className="w-fit" loading={busy}>
        {button}
      </Button>
    </form>
  );
}

function Invitations({ group }: { group: GroupDetails }) {
  const { invite, cancelInvite } = useGroupMutations();
  const toast = useToast();
  const { tz, today } = useToday();
  const [link, setLink] = useState<string | null>(null);
  const failed = (e: unknown) => toast.show({ text: sharedErrorText(e) });
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.show({ text: 'הקישור הועתק.' });
    } catch {
      toast.show({ text: 'אפשר לסמן את הקישור ולהעתיק אותו ידנית.' });
    }
  };
  const create = () => invite.mutateAsync(group.id).then(({ token }) => setLink(inviteLink(location.origin, token)), failed);
  return (
    <section aria-labelledby="invite-title" className="grid gap-s3">
      <h2 id="invite-title" className="text-sub">
        הזמנה לקבוצה
      </h2>
      <p className="m-0 text-secondary">כל קישור מתאים להצטרפות אחת ותקף ל-7 ימים.</p>
      {link && (
        <div className="grid gap-s2 bg-panel border border-divider rounded-lg p-s4">
          <TextField label="הקישור להזמנה" readOnly dir="ltr" value={link} hint="הקישור מוצג רק עכשיו. אחרי היציאה מהמסך אפשר ליצור חדש." onFocus={(e) => e.target.select()} />
          <Button variant="primary" className="w-fit" onClick={() => void copy(link)}>
            <Copy className="size-5" aria-hidden={true} />
            העתקת הקישור
          </Button>
        </div>
      )}
      <Button className="w-fit" loading={invite.isPending} onClick={() => void create()}>
        {link ? 'קישור נוסף' : 'יצירת קישור הזמנה'}
      </Button>
      {group.invites.length > 0 && (
        <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg" data-testid="invites">
          {group.invites.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-s3 px-s4 py-s2 border-b border-divider last:border-b-0">
              <span className="flex-1 min-w-0 text-sm">
                קישור פתוח של {personName(group.people, i.created_by)}, עד {momentText(i.expires_at, tz, today)}
              </span>
              <Button
                variant="danger"
                disabled={cancelInvite.isPending}
                onClick={() => {
                  setLink(null);
                  cancelInvite.mutate(i.id, { onError: failed });
                }}
              >
                ביטול הקישור
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
