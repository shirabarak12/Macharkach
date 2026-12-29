import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { ConfirmDialog } from '@/components/ui/dialog';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { BackToSettings } from '@/features/settings/back-link';
import type { Category } from '@/lib/types';
import { cn } from '@/lib/cn';
import { CATEGORY_COLORS } from '@shared/tasks';
import { categoryErrorText, useCategories, useCategoryMutations } from './api';
import { colorClass } from './category-badge';

function ColorPicker({ value, onChange, name }: { value: string; onChange: (c: string) => void; name: string }) {
  return (
    <fieldset className="border-0 p-0 m-0">
      <legend className="font-bold mb-s1">צבע</legend>
      <div className="flex flex-wrap gap-s2">
        {CATEGORY_COLORS.map((c) => (
          <label
            key={c.id}
            className={cn(
              'inline-flex items-center gap-s1 min-h-touch px-s3 rounded-full border cursor-pointer text-ink has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus',
              colorClass(c.id),
              value === c.id ? 'border-text font-bold' : 'border-transparent',
            )}
          >
            <input type="radio" name={name} className="sr-only" checked={value === c.id} onChange={() => onChange(c.id)} />
            <span aria-hidden="true">{value === c.id ? '✓' : ''}</span>
            {c.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** S16 → categories: create, rename, recolour, delete (tasks move to "כללי"). */
export function CategoriesPage() {
  const categories = useCategories();
  const m = useCategoryMutations();
  const toast = useToast();
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  // Suggests a colour no category uses yet, so every category keeps its own.
  const used = new Set((categories.data ?? []).map((c) => c.color));
  const color = picked ?? CATEGORY_COLORS.find((c) => !used.has(c.id))?.id ?? 'general';
  const [createError, setCreateError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Category | null>(null);
  const [toDelete, setToDelete] = useState<Category | null>(null);

  const create = async () => {
    setCreateError(null);
    if (!name.trim()) {
      setCreateError('יש להזין שם לקטגוריה.');
      return;
    }
    try {
      await m.create.mutateAsync({ name, color });
      setName('');
      setPicked(null);
      toast.show({ text: 'הקטגוריה נוספה.' });
    } catch (e) {
      setCreateError(categoryErrorText(e));
    }
  };

  return (
    <div className="grid gap-s5 max-w-[640px]">
      <BackToSettings />
      <h1 className="text-title">קטגוריות</h1>

      <form
        noValidate
        className="grid gap-s3 bg-panel border border-divider rounded-lg p-s4"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <h2 className="text-card">קטגוריה חדשה</h2>
        <TextField label="שם" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} error={createError ?? undefined} />
        <ColorPicker value={color} onChange={setPicked} name="new-color" />
        <div>
          <Button type="submit" variant="primary" loading={m.create.isPending}>
            הוספה
          </Button>
        </div>
      </form>

      {categories.isPending ? (
        <Loading />
      ) : categories.isError ? (
        <ErrorNotice onRetry={() => void categories.refetch()}>לא הצלחנו לטעון את הקטגוריות.</ErrorNotice>
      ) : (
        <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg" data-testid="category-list">
          {categories.data.map((c) =>
            editing?.id === c.id ? (
              <EditRow key={c.id} category={c} onDone={() => setEditing(null)} />
            ) : (
              <li key={c.id} className="flex flex-wrap items-center gap-s3 px-s4 py-s2 min-h-touch border-b border-divider last:border-b-0">
                <span className={cn('size-s4 rounded-full shrink-0', colorClass(c.color))} aria-hidden="true" />
                <span className="flex-1 min-w-[96px] break-words">{c.name}</span>
                <Button variant="ghost" aria-label={`עריכה: ${c.name}`} onClick={() => setEditing(c)}>
                  עריכה
                </Button>
                {!c.is_default_general && (
                  <Button variant="ghost" className="text-danger" aria-label={`מחיקה: ${c.name}`} onClick={() => setToDelete(c)}>
                    מחיקה
                  </Button>
                )}
              </li>
            ),
          )}
        </ul>
      )}

      <ConfirmDialog
        open={Boolean(toDelete)}
        title={`למחוק את "${toDelete?.name ?? ''}"?`}
        confirmLabel="מחיקה"
        danger
        busy={m.remove.isPending}
        onCancel={() => setToDelete(null)}
        onConfirm={() => {
          if (!toDelete) return;
          m.remove.mutate(toDelete.id, {
            onSuccess: (moved) => {
              toast.show({ text: moved ? `הקטגוריה נמחקה. ${moved} משימות עברו ל"כללי".` : 'הקטגוריה נמחקה.' });
              setToDelete(null);
            },
            onError: (e) => {
              toast.show({ text: categoryErrorText(e) });
              setToDelete(null);
            },
          });
        }}
      >
        <p className="m-0">המשימות לא יימחקו. כל המשימות בקטגוריה הזאת יעברו לקטגוריה "כללי".</p>
      </ConfirmDialog>
    </div>
  );
}

function EditRow({ category, onDone }: { category: Category; onDone: () => void }) {
  const m = useCategoryMutations();
  const toast = useToast();
  const [name, setName] = useState(category.name);
  const [color, setColor] = useState(category.color);
  const [error, setError] = useState<string | null>(null);
  return (
    <li className="px-s4 py-s3 border-b border-divider last:border-b-0">
      <form
        noValidate
        className="grid gap-s3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) {
            setError('יש להזין שם לקטגוריה.');
            return;
          }
          m.update.mutate(
            { id: category.id, name, color },
            {
              onSuccess: () => {
                toast.show({ text: 'הקטגוריה עודכנה.' });
                onDone();
              },
              onError: (err) => setError(categoryErrorText(err)),
            },
          );
        }}
      >
        <TextField label="שם הקטגוריה" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} error={error ?? undefined} autoFocus />
        <ColorPicker value={color} onChange={setColor} name={`color-${category.id}`} />
        <div className="flex gap-s2">
          <Button type="submit" variant="primary" loading={m.update.isPending}>
            שמירה
          </Button>
          <Button variant="outline" onClick={onDone}>
            ביטול
          </Button>
        </div>
      </form>
    </li>
  );
}
