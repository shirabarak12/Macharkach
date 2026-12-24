import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import { useAuth } from '@/app/auth-context';
import type { InspirationMessage } from '@/lib/types';

export function useInspirationPool() {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useQuery({
    queryKey: queryKeys.inspiration(userId),
    enabled: Boolean(userId),
    staleTime: 60 * 60 * 1000,
    queryFn: () => api<InspirationMessage[]>('GET', '/inspiration'),
  });
}
