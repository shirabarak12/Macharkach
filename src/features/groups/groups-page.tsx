import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, ChevronLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useUnread } from '@/features/updates/api';
import { groupNameSchema, membersText, openTasksText } from '@shared/groups';
import { TASK_ERROR_TEXT, classifyTaskError } from '@shared/tasks';
import { useGroupMutations, useGroups } from './api';

/** S11. */
export function GroupsPage() {
  const groups = useGroups();
  const unread = useUnread();
  return (
    <div className="grid gap-s5 max-w-[640px]">
      <header className="grid gap-s1">
        <h1 className="text-title">קבוצות</h1>
        <p className="m-0 text-secondary">רשימות משימות משותפות. היומן, הפתקים והמשימות הפרטיות לא נחשפים לקבוצה.</p>
      </header>
      <Link to="/updates" className="inline-flex items-center gap-s2 min-h-touch w-fit">
        <Bell className="size-5" aria-hidden={true} />
        עדכונים
        {unread > 0 && <strong className="rounded-full inverse text-sm px-s2">{unread === 1 ? 'חדש אחד' : `${unread} חדשים`}</strong>}
      </Link>
      {groups.isPending ? (
        <Loading label="טוען קבוצות…" />
      ) : groups.isError ? (
        <ErrorNotice onRetry={() => void groups.refetch()}>לא הצלחנו לטעון את הקבוצות.</ErrorNotice>
      ) : groups.data.length === 0 ? (
        <p className="bg-panel border border-divider rounded-lg p-s6 text-center m-0">אין עדיין קבוצות. אפשר ליצור קבוצה כאן למטה, או להצטרף דרך קישור הזמנה.</p>
      ) : (
        <ul className="list-none m-0 p-0 grid gap-s3" data-testid="groups">
          {groups.data.map((g) => (
            <li key={g.id}>
              <Link to={`/groups/${g.id}`} className="flex items-center gap-s3 bg-panel border border-divider rounded-lg p-s4 no-underline text-text">
                <span className="flex-1 min-w-0 grid gap-s1">
                  <span className="text-card font-bold break-words">{g.name}</span>
                  <span className="text-sm text-secondary">
                    {membersText(g.members)} · {openTasksText(g.open_tasks)}
                  </span>
                  {g.waiting > 0 && <span className="text-sm font-bold">{g.waiting === 1 ? 'בקשה אחת מחכה לתשובה' : `${g.waiting} בקשות מחכות לתשובה`}</span>}
                </span>
                <ChevronLeft className="size-5 text-secondary" aria-hidden={true} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <NewGroup />
    </div>
  );
}

function NewGroup() {
  const { create } = useGroupMutations();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    const parsed = groupNameSchema.safeParse(name);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? '');
    setError(null);
    create.mutateAsync(parsed.data).then(
      ({ id }) => navigate(`/groups/${id}`),
      (e: unknown) => setError(TASK_ERROR_TEXT[classifyTaskError(e)]),
    );
  };
  return (
    <form
      noValidate
      className="grid gap-s3 bg-panel border border-divider rounded-lg p-s4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <h2 className="text-card">קבוצה חדשה</h2>
      <TextField label="שם הקבוצה" maxLength={60} placeholder="למשל: הבית שלנו" value={name} error={error ?? undefined} onChange={(e) => setName(e.target.value)} />
      <Button type="submit" variant="primary" className="w-fit" loading={create.isPending}>
        יצירת קבוצה
      </Button>
    </form>
  );
}
