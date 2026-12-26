import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import { newOperationId } from '@/lib/operation-id';
import { useAuth } from '@/app/auth-context';
import type { Task } from '@/lib/types';
import type { AvailabilityRow, CalendarData, EventFields, EventRow } from '@shared/calendar';

const useUserId = () => useAuth().session?.user.id ?? '';

/** Everything between two local days, both included. */
export function useCalendar(from: string, to: string, enabled = true) {
  const userId = useUserId();
  return useQuery({
    queryKey: queryKeys.calendar(userId, from, to),
    enabled: Boolean(userId) && enabled,
    refetchOnWindowFocus: 'always', // home left open in one tab shows what was saved in another
    queryFn: () => api<CalendarData<Task>>('GET', `/calendar?from=${from}&to=${to}`),
  });
}

export function useEvent(id: string | undefined) {
  const userId = useUserId();
  return useQuery({
    gcTime: 0, // the event screen starts from what is on the server now
    queryKey: queryKeys.event(userId, id ?? ''),
    enabled: Boolean(userId && id),
    queryFn: () =>
      api<EventRow>('GET', `/events/${encodeURIComponent(id ?? '')}`).catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 404) return null;
        throw err;
      }),
  });
}

export function useEventMutations() {
  const qc = useQueryClient();
  const userId = useUserId();
  const invalidate = () => qc.invalidateQueries({ queryKey: queryKeys.tasks(userId) });
  const save = useMutation({
    mutationFn: (input: { id: string | null; fields: EventFields; expectedVersion: number | null }) =>
      api<EventRow>('POST', '/events/save', { ...input, operationId: newOperationId() }),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: (e: EventRow) => api<{ ok: true }>('POST', `/events/${e.id}/delete`, { expectedVersion: e.version }),
    onSuccess: invalidate,
  });
  return { save, remove };
}

export function useAvailability() {
  const userId = useUserId();
  return useQuery({
    queryKey: queryKeys.availability(userId),
    enabled: Boolean(userId),
    queryFn: () => api<AvailabilityRow[]>('GET', '/availability'),
  });
}

export function useSaveAvailability() {
  const qc = useQueryClient();
  const userId = useUserId();
  return useMutation({
    mutationFn: (rows: AvailabilityRow[]) => api<{ ok: true }>('PUT', '/availability', rows),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.availability(userId) }),
  });
}
