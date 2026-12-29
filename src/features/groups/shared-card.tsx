import { Link } from 'react-router-dom';
import { ErrorNotice } from '@/components/ui/status';
import { useToday } from '@/features/tasks/use-today';
import { NO_NAME } from '@shared/groups';
import { dayLabel } from '@shared/tasks';
import { useSharedMine } from './api';
import { Answer } from './shared-task-item';

/** S03: requests that wait for an answer, and the open tasks I took from my groups. */
export function SharedCard() {
  const { today } = useToday();
  const list = useSharedMine();
  if (list.isError) return <ErrorNotice onRetry={() => void list.refetch()}>לא הצלחנו לטעון את המשימות המשותפות.</ErrorNotice>;
  if (!list.data?.length) return null;
  return (
    <section aria-labelledby="shared-title" className="grid gap-s2">
      <div className="flex items-center justify-between gap-s2">
        <h2 id="shared-title" className="text-sub">
          משימות משותפות
        </h2>
        <Link to="/groups" className="min-h-touch inline-flex items-center">
          לקבוצות
        </Link>
      </div>
      <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg" data-testid="shared">
        {list.data.map((t) => (
          <li key={t.id} className="grid gap-s2 px-s4 py-s2 border-b border-divider last:border-b-0">
            <Link to={t.my_copy ? `/tasks/${t.my_copy}` : `/groups/${t.group_id}`} state={{ from: '/' }} className="flex items-center min-h-touch no-underline text-text">
              <span className="min-w-0 break-words">{t.title}</span>
            </Link>
            <p className="m-0 text-sm text-secondary">
              {t.group_name}
              {t.assignment === 'pending' && ` · בקשה של ${t.from ?? NO_NAME}`}
              {t.due_date && ` · עד ${dayLabel(t.due_date, today)}`}
            </p>
            {t.assignment === 'pending' && (
              <div className="flex flex-wrap gap-s2 pb-s2">
                <Answer task={t} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
