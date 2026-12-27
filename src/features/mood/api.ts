import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/auth-context';
import { api } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import type { MoodCheck } from '@shared/mood';

const useUserId = () => useAuth().session?.user.id ?? '';

/** All reports, the newest first. */
export function useMoods() {
  const userId = useUserId();
  return useQuery({ queryKey: queryKeys.mood(userId), enabled: Boolean(userId), queryFn: () => api<MoodCheck[]>('GET', '/mood') });
}

export function useMoodMutations() {
  const qc = useQueryClient();
  const userId = useUserId();
  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.mood(userId) });
  const save = useMutation({ mutationFn: (report: Pick<MoodCheck, 'mood' | 'load'>) => api<MoodCheck>('POST', '/mood', report), onSuccess: refresh });
  /** null = the whole history. */
  const remove = useMutation({ mutationFn: (id: string | null) => api('DELETE', id ? `/mood/${id}` : '/mood'), onSettled: refresh });
  return { save, remove };
}
