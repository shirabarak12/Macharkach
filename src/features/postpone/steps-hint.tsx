import { Link } from 'react-router-dom';
import type { Task } from '@/lib/types';
import { MANY_POSTPONEMENTS } from '@shared/planning';

/** A task that keeps being postponed gets an offer to break it into steps. */
export function StepsHint({ task }: { task: Task }) {
  const times = task.postponed_count ?? 0;
  if (times < MANY_POSTPONEMENTS || task.parent_id || task.status === 'completed') return null;
  return (
    <p className="m-0 rounded-sm pastel bg-butter p-s2 text-sm">
      המשימה הזאת נדחתה כבר {times === 2 ? 'פעמיים' : `${times} פעמים`}. אולי יעזור <Link to={`/tasks/${task.id}/steps`}>לפרק אותה לצעדים קטנים</Link>.
    </p>
  );
}
