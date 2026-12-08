import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus, Trash } from 'lucide-react';
import { Button, buttonClasses } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { SelectField } from '@/components/ui/select';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useCategories } from '@/features/categories/api';
import { DATE_FILTERS, type DateFilter } from '@shared/tasks';
import { useTaskList, useTaskMeta, type TaskFilters } from './api';
import { TaskItem } from './task-item';
import { useTaskActions } from './use-task-actions';
import { useToday } from './use-today';

type StatusFilter = TaskFilters['status'];
const STATUS_OPTIONS: Array<{ id: Exclude<StatusFilter, null>; label: string }> = [
  { id: 'open', label: 'פתוחות' },
  { id: 'not_started', label: 'טרם התחילו' },
  { id: 'in_progress', label: 'בתהליך' },
  { id: 'completed', label: 'הושלמו' },
];

/** S04: list, search, filters (combined and resettable), pagination. Filters live in the URL. */
export function TasksPage() {
  const [params, setParams] = useSearchParams();
  const { tz, today, now } = useToday();
  const categories = useCategories();
  const actions = useTaskActions();
  const [queryInput, setQueryInput] = useState(params.get('q') ?? '');

  const filters: TaskFilters = useMemo(
    () => ({
      query: params.get('q') ?? '',
      categoryId: params.get('category'),
      status: (STATUS_OPTIONS.find((s) => s.id === params.get('status'))?.id ?? null) as StatusFilter,
      date: (DATE_FILTERS.find((d) => d.id === params.get('date'))?.id ?? null) as DateFilter | null,
      deleted: false,
      today,
    }),
    [params, today],
  );
  const list = useTaskList(filters);
  const tasks = list.data?.pages.flat() ?? [];
  const meta = useTaskMeta(tasks.map((t) => t.id));
  const byId = new Map((categories.data ?? []).map((c) => [c.id, c]));
  const anyFilter = Boolean(filters.query || filters.categoryId || filters.status || filters.date);

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <div className="grid gap-s5 max-w-[760px]">
      <header className="flex items-center justify-between gap-s3 flex-wrap">
        <h1 className="text-title">משימות</h1>
        <Link to="/tasks/new" className={buttonClasses('primary')}>
          <Plus className="size-5" aria-hidden={true} />
          משימה חדשה
        </Link>
      </header>

      <div className="grid gap-s3 bg-panel border border-divider rounded-lg p-s4">
        <form
          role="search"
          className="flex gap-s2 items-end"
          onSubmit={(e) => {
            e.preventDefault();
            setParam('q', queryInput.trim() || null);
          }}
        >
          <div className="flex-1">
            <TextField
              label="חיפוש לפי שם או תיאור"
              type="search"
              value={queryInput}
              onChange={(e) => {
                setQueryInput(e.target.value);
                if (e.target.value === '') setParam('q', null);
              }}
            />
          </div>
          <Button type="submit" variant="outline">
            חיפוש
          </Button>
        </form>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-s3">
          <SelectField label="קטגוריה" value={filters.categoryId ?? ''} onChange={(e) => setParam('category', e.target.value || null)}>
            <option value="">הכול</option>
            {(categories.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectField>
          <SelectField label="סטטוס" value={filters.status ?? ''} onChange={(e) => setParam('status', e.target.value || null)}>
            <option value="">הכול</option>
            {STATUS_OPTIONS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </SelectField>
          <SelectField label="תאריך" value={filters.date ?? ''} onChange={(e) => setParam('date', e.target.value || null)}>
            <option value="">הכול</option>
            {DATE_FILTERS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </SelectField>
        </div>
        {anyFilter && (
          <div>
            <Button
              variant="ghost"
              onClick={() => {
                setQueryInput('');
                setParams(new URLSearchParams(), { replace: true });
              }}
            >
              איפוס סינון
            </Button>
          </div>
        )}
      </div>

      <section aria-label="רשימת המשימות" aria-busy={list.isFetching || undefined}>
        {list.isPending ? (
          <Loading label="טוען משימות…" />
        ) : list.isError ? (
          <ErrorNotice onRetry={() => void list.refetch()}>לא הצלחנו לטעון את המשימות.</ErrorNotice>
        ) : tasks.length === 0 ? (
          <div className="bg-panel border border-divider rounded-lg p-s6 text-center grid gap-s3 justify-items-center">
            <p className="m-0">{anyFilter ? 'לא נמצאו משימות שמתאימות לחיפוש.' : 'אין עדיין משימות. אפשר להתחיל במשימה אחת קטנה.'}</p>
            {!anyFilter && (
              <Link to="/tasks/new" className={buttonClasses('secondary')}>
                הוספת משימה
              </Link>
            )}
          </div>
        ) : (
          <>
            <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg" data-testid="task-list">
              {tasks.map((t) => (
                <TaskItem
                  key={t.id}
                  task={t}
                  category={t.category_id ? byId.get(t.category_id) : undefined}
                  tz={tz}
                  today={today}
                  now={now}
                  busy={actions.busy}
                  meta={meta.data?.get(t.id)}
                  onToggle={actions.toggle}
                  onDelete={actions.remove}
                />
              ))}
            </ul>
            {list.hasNextPage && (
              <div className="mt-s3 text-center">
                <Button variant="outline" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                  טעינת משימות נוספות
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      {actions.dialog}
      <Link to="/tasks/trash" className="inline-flex items-center gap-s2 min-h-touch w-fit">
        <Trash className="size-5" aria-hidden={true} />
        משימות שנמחקו (סל מחזור)
      </Link>
    </div>
  );
}
