import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { TASK_ERROR_TEXT, classifyTaskError } from '@shared/tasks';
import { useTaskList, useTaskMutations } from './api';
import { useToday } from './use-today';

const KEEP_DAYS = 30;

function daysLeft(deletedAt: string, now: Date): number {
  const ms = Date.parse(deletedAt) + KEEP_DAYS * 86_400_000 - now.getTime();
  return Math.min(KEEP_DAYS, Math.max(0, Math.ceil(ms / 86_400_000)));
}

/** Recycle bin: tasks deleted in the last 30 days can be restored. */
export function TrashPage() {
  const { today, now } = useToday();
  const list = useTaskList({ query: '', categoryId: null, status: null, date: null, deleted: true, today });
  const m = useTaskMutations();
  const toast = useToast();
  const tasks = list.data?.pages.flat() ?? [];

  return (
    <div className="grid gap-s5 max-w-[760px]">
      <Link to="/tasks" className="inline-flex items-center gap-s1 min-h-touch no-underline text-text font-bold w-fit">
        <ChevronRight className="size-5" aria-hidden={true} />
        חזרה למשימות
      </Link>
      <header className="grid gap-s1">
        <h1 className="text-title">סל מחזור</h1>
        <p className="m-0 text-secondary">משימות שנמחקו נשמרות כאן {KEEP_DAYS} יום, ואז נמחקות לצמיתות.</p>
      </header>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorNotice onRetry={() => void list.refetch()}>לא הצלחנו לטעון את סל המחזור.</ErrorNotice>
      ) : tasks.length === 0 ? (
        <p className="bg-panel border border-divider rounded-lg p-s6 text-center m-0">סל המחזור ריק.</p>
      ) : (
        <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg" data-testid="trash-list">
          {tasks.map((t) => (
            <li key={t.id} className="flex items-center gap-s3 px-s4 py-s2 min-h-touch border-b border-divider last:border-b-0">
              <div className="flex-1 min-w-0">
                <p className="m-0 break-words">{t.title}</p>
                <p className="m-0 text-xs text-secondary">
                  {t.deleted_at ? `יימחק לצמיתות בעוד ${daysLeft(t.deleted_at, now)} ימים` : ''}
                </p>
              </div>
              <Button
                variant="outline"
                aria-label={`שחזור: ${t.title}`}
                disabled={m.restore.isPending}
                onClick={() =>
                  m.restore.mutate(t.id, {
                    onSuccess: () => toast.show({ text: 'המשימה שוחזרה.' }),
                    onError: (e) => toast.show({ text: TASK_ERROR_TEXT[classifyTaskError(e)] }),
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
        <Button variant="outline" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          טעינת נוספות
        </Button>
      )}
    </div>
  );
}
