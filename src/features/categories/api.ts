import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import { useAuth } from '@/app/auth-context';
import type { Category } from '@/lib/types';

export function useCategories() {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useQuery({
    queryKey: queryKeys.categories(userId),
    enabled: Boolean(userId),
    queryFn: () => api<Category[]>('GET', '/categories'),
  });
}

export function categoryErrorText(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  if (code === '23505') return 'כבר יש קטגוריה בשם הזה.';
  if (code === '23514') return 'השם חייב לכלול 1 עד 40 תווים.';
  if (code === 'MK422') return 'אי אפשר למחוק את הקטגוריה "כללי".';
  return 'לא הצלחנו לשמור. אפשר לנסות שוב.';
}

export function useCategoryMutations() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  const invalidate = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: queryKeys.categories(userId) }),
      qc.invalidateQueries({ queryKey: queryKeys.tasks(userId) }),
    ]);

  const create = useMutation({
    mutationFn: (input: { name: string; color: string }) => api('POST', '/categories', input),
    onSuccess: invalidate,
  });
  const update = useMutation({
    mutationFn: ({ id, ...input }: { id: string; name: string; color: string }) => api('PATCH', `/categories/${id}`, input),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await api<{ moved: number }>('DELETE', `/categories/${id}`)).moved,
    onSuccess: invalidate,
  });
  return { create, update, remove };
}
