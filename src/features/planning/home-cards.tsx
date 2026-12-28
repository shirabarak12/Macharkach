import { Link } from 'react-router-dom';
import { Button, buttonClasses } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ErrorNotice } from '@/components/ui/status';
import { useCategories } from '@/features/categories/api';
import { CategoryBadge } from '@/features/categories/category-badge';
import { useProfile } from '@/features/profile/api';
import { useToday } from '@/features/tasks/use-today';
import { useMorning, usePlanMutations, useTop } from './api';

/** S03 "הכי חשוב היום": up to three open tasks, each with its reason. Fewer is fine. */
export function TopTasks() {
  const top = useTop();
  const categories = useCategories();
  if (top.isError) return <ErrorNotice onRetry={() => void top.refetch()}>לא הצלחנו לטעון את מה שהכי חשוב היום.</ErrorNotice>;
  if (!top.data?.length) return null;
  return (
    <section aria-labelledby="top-title" className="grid gap-s2">
      <h2 id="top-title" className="text-sub">
        הכי חשוב היום
      </h2>
      <ol className="list-none m-0 p-0 bg-panel border border-divider rounded-lg" data-testid="top">
        {top.data.map(({ task, reason }, i) => {
          const category = categories.data?.find((c) => c.id === task.category_id);
          return (
            <li key={task.id} className="flex items-start gap-s3 px-s4 py-s2 border-b border-divider last:border-b-0">
              <span className="grid place-items-center size-touch shrink-0 rounded-full pastel bg-butter text-ink font-bold" aria-hidden="true">
                {i + 1}
              </span>
              <div className="flex-1 min-w-0 grid">
                <Link to={`/tasks/${task.id}`} state={{ from: '/' }} className="flex items-center min-h-touch no-underline text-text">
                  <span className="min-w-0 break-words">{task.title}</span>
                </Link>
                <div className="flex flex-wrap items-center gap-s2 text-sm text-secondary">
                  {category && <CategoryBadge category={category} />}
                  <span>{reason}</span>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** One proposal in the morning, when it is turned on in the settings. */
export function MorningCard() {
  const { today } = useToday();
  const preferences = useProfile().data?.preferences;
  const morning = useMorning(today, Boolean(preferences?.proactive_enabled && preferences.ai_enabled));
  const { reject } = usePlanMutations(today);
  const plan = morning.data?.plan;
  if (!plan) return null; // it never gets in the way: no waiting and no error here
  const titles = new Map(morning.data?.tasks.map((t) => [t.id, t.title]));
  const items = plan.payload.items.filter((i) => titles.has(i.taskId));
  if (!items.length) return null;
  return (
    <section aria-labelledby="morning-title" data-testid="morning">
      <Card tone="butter" className="grid gap-s3">
        <h2 id="morning-title" className="text-card font-bold">
          הצעה לבוקר
        </h2>
        <ul className="list-none m-0 p-0 grid gap-s1">
          {items.slice(0, 3).map((i) => (
            <li key={i.taskId} className="flex gap-s2">
              <span className="font-bold">{i.start}</span>
              <span className="min-w-0 break-words">{titles.get(i.taskId)}</span>
            </li>
          ))}
          {items.length > 3 && <li>{items.length === 4 ? 'ועוד משימה אחת' : `ועוד ${items.length - 3} משימות`}</li>}
        </ul>
        <p className="m-0 text-sm">הצעת AI. שום דבר לא משתנה עד האישור.</p>
        <div className="flex flex-wrap gap-s2">
          <Link to="/planning" className={buttonClasses('primary')}>
            לראות ולאשר
          </Link>
          <Button variant="outline" disabled={reject.isPending} onClick={() => reject.mutate(plan.id)}>
            לא היום
          </Button>
        </div>
      </Card>
    </section>
  );
}
