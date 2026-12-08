import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Hourglass, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { ErrorNotice } from '@/components/ui/status';
import { useAuth } from '@/app/auth-context';
import { supabase } from '@/lib/supabase';
import { queryKeys } from '@/lib/query-keys';
import type { Task } from '@/lib/database.types';
import { TASK_ERROR_TEXT, classifyTaskError } from '@shared/tasks';
import { useTaskMeta, useTaskMutations } from './api';

/** S05 dependencies: "this task waits for…". Cycles are refused by the server with an explanation. */
export function DependenciesSection({ task, today }: { task: Task; today: string }) {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  const meta = useTaskMeta([task.id]);
  const m = useTaskMutations();
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [error, setError] = useState<string | null>(null);
  const prerequisites = meta.data?.get(task.id)?.prerequisites ?? [];
  const current = prerequisites.map((p) => p.id);

  const candidates = useQuery({
    queryKey: [...queryKeys.tasks(userId), 'dep-candidates', submitted, today],
    enabled: Boolean(userId && submitted),
    queryFn: async (): Promise<Task[]> => {
      const { data, error: e } = await supabase.rpc('search_tasks', { p_query: submitted, p_status: 'open', p_today: today, p_limit: 10 });
      if (e) throw e;
      return data;
    },
  });
  const options = (candidates.data ?? []).filter((t) => t.id !== task.id && !current.includes(t.id));

  const update = async (next: string[], added?: Task) => {
    setError(null);
    try {
      await m.setDependencies.mutateAsync({ taskId: task.id, prerequisites: next });
      if (added) {
        setQuery('');
        setSubmitted('');
      }
    } catch (e) {
      const kind = classifyTaskError(e);
      setError(kind === 'cycle' && added ? `אי אפשר להוסיף את „${added.title}”. ${TASK_ERROR_TEXT.cycle}` : TASK_ERROR_TEXT[kind]);
    }
  };

  const waiting = prerequisites.some((p) => p.status !== 'completed');

  return (
    <section aria-labelledby="deps-title" className="grid gap-s3 border border-divider rounded-lg p-s4">
      <h2 id="deps-title" className="text-sub m-0">
        ממתינה למשימות אחרות
      </h2>
      {prerequisites.length === 0 ? (
        <p className="m-0 text-sm text-secondary">אפשר לסמן שהמשימה הזאת מחכה שמשימה אחרת תושלם קודם.</p>
      ) : (
        <>
          {waiting && (
            <p className="m-0 text-sm rounded-md bg-butter text-ink p-s2">יש תלות שעוד לא הושלמה, לכן כדאי לחכות עם המשימה הזאת.</p>
          )}
          <ul className="list-none m-0 p-0" data-testid="dependency-list">
            {prerequisites.map((p) => (
              <li key={p.id} className="flex items-center gap-s2 min-h-touch border-b border-divider last:border-b-0">
                {p.status === 'completed' ? (
                  <CheckCircle2 className="size-5 text-success shrink-0" aria-label="הושלמה" />
                ) : (
                  <Hourglass className="size-5 text-secondary shrink-0" aria-label="עוד לא הושלמה" />
                )}
                <Link to={`/tasks/${p.id}`} className="flex-1 break-words">
                  {p.title}
                </Link>
                <button
                  type="button"
                  onClick={() => void update(current.filter((id) => id !== p.id))}
                  disabled={m.setDependencies.isPending}
                  aria-label={`הסרת התלות ב: ${p.title}`}
                  className="grid place-items-center size-touch rounded-md bg-transparent border-0 text-secondary cursor-pointer hover:text-danger"
                >
                  <X className="size-5" aria-hidden={true} />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <form
        role="search"
        className="flex gap-s2 items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(query.trim());
        }}
      >
        <div className="flex-1">
          <TextField label="הוספת משימה שצריך לסיים קודם" type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <Button type="submit" variant="outline">
          חיפוש
        </Button>
      </form>
      {submitted && candidates.isSuccess && options.length === 0 && <p className="m-0 text-sm text-secondary">לא נמצאו משימות פתוחות מתאימות.</p>}
      {options.length > 0 && (
        <ul className="list-none m-0 p-0 grid gap-s1" aria-label="תוצאות">
          {options.map((t) => (
            <li key={t.id}>
              <Button variant="ghost" disabled={m.setDependencies.isPending} onClick={() => void update([...current, t.id], t)}>
                הוספה: {t.title}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && <ErrorNotice>{error}</ErrorNotice>}
    </section>
  );
}
