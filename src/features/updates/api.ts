import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/auth-context';
import { api } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import type { ShownReminder, Update } from '@shared/groups';

export function useUpdates() {
  const userId = useAuth().session?.user.id ?? '';
  return useQuery({ queryKey: queryKeys.updates(userId), enabled: Boolean(userId), queryFn: () => api<Array<Update | ShownReminder>>('GET', '/updates') });
}

export const useUnread = () => useUpdates().data?.filter((u) => !u.read_at).length ?? 0;

export function useMarkRead() {
  const qc = useQueryClient();
  const userId = useAuth().session?.user.id ?? '';
  return useMutation({
    mutationFn: () => api('POST', '/updates/read', {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.updates(userId) }),
  });
}
