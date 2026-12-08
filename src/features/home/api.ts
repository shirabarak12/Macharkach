import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { queryKeys } from '@/lib/query-keys';
import { useAuth } from '@/app/auth-context';

export function useInspirationPool() {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useQuery({
    queryKey: queryKeys.inspiration(userId),
    enabled: Boolean(userId),
    staleTime: 60 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('inspiration_messages')
        .select('id, text, sort_order')
        .eq('active', true)
        .order('sort_order');
      if (error) throw error;
      return data;
    },
  });
}
