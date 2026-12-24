import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import { useAuth } from '@/app/auth-context';
import type { ManagedUser } from '@/lib/types';
import type { NewUserInput } from '@shared/contracts';

export function useManagedUsers() {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useQuery({
    queryKey: queryKeys.managedUsers(userId),
    enabled: session?.user.role === 'admin',
    queryFn: () => api<ManagedUser[]>('GET', '/admin/users'),
  });
}

export function useAdminMutations() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const onSuccess = () => qc.invalidateQueries({ queryKey: queryKeys.managedUsers(session?.user.id ?? '') });
  return {
    create: useMutation({ mutationFn: (input: NewUserInput) => api('POST', '/admin/users', input), onSuccess }),
    setBlocked: useMutation({
      mutationFn: ({ id, blocked }: { id: string; blocked: boolean }) => api('POST', `/admin/users/${id}/block`, { blocked }),
      onSuccess,
    }),
    resetPassword: useMutation({
      mutationFn: ({ id, password }: { id: string; password: string }) => api('POST', `/admin/users/${id}/password`, { password }),
    }),
  };
}

export function createUserErrorText(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  if (code === '23505') return 'כבר יש משתמש עם כתובת המייל הזאת.';
  return 'לא הצלחנו להוסיף את המשתמש. אפשר לנסות שוב.';
}
