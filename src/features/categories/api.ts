import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { queryKeys } from '@/lib/query-keys';
import { useAuth } from '@/app/auth-context';
import type { Category } from '@/lib/database.types';

export function useCategories() {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useQuery({
    queryKey: queryKeys.categories(userId),
    enabled: Boolean(userId),
    queryFn: async (): Promise<Category[]> => {
      const { data, error } = await supabase
        .from('categories')
        .select('*')
        .is('archived_at', null)
        .order('sort_order')
        .order('created_at');
      if (error) throw error;
      return data;
    },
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
    mutationFn: async (input: { name: string; color: string }) => {
      const { error } = await supabase.from('categories').insert({ name: input.name.trim(), color: input.color });
      if (error) throw error;
    },
    onSuccess: invalidate,
  });
  const update = useMutation({
    mutationFn: async (input: { id: string; name: string; color: string }) => {
      const { data, error } = await supabase
        .from('categories')
        .update({ name: input.name.trim(), color: input.color })
        .eq('id', input.id)
        .select('id');
      if (error) throw error;
      if (!data.length) throw { code: 'MK404' };
    },
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.rpc('category_delete', { p_id: id });
      if (error) throw error;
      return data;
    },
    onSuccess: invalidate,
  });
  return { create, update, remove };
}
