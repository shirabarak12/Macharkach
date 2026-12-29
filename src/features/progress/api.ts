import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/auth-context';
import { api } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import type { Period, Progress } from '@shared/progress';

export function useProgress(period: Period) {
  const userId = useAuth().session?.user.id ?? '';
  return useQuery({ queryKey: queryKeys.progress(userId, period), enabled: Boolean(userId), queryFn: () => api<Progress>('GET', `/progress?period=${period}`) });
}

export function useSummaryMutations(period: Period) {
  const qc = useQueryClient();
  const userId = useAuth().session?.user.id ?? '';
  const onSuccess = () => qc.invalidateQueries({ queryKey: queryKeys.progress(userId, period) });
  const ask = useMutation({ mutationFn: () => api('POST', '/progress/summary', { period }), onSuccess });
  const remove = useMutation({ mutationFn: (week: string) => api('POST', '/progress/summary/delete', { week }), onSuccess });
  return { ask, remove };
}
