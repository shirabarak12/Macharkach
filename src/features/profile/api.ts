import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import type { Preferences, Profile } from '@/lib/types';
import { useAuth } from '@/app/auth-context';
import { PRIVACY_VERSION, TERMS_VERSION } from '@shared/legal';
import { deviceTimeZone } from '@shared/dates';
import type { OnboardingInput } from '@shared/contracts';

export type ProfileBundle = { profile: Profile; preferences: Preferences };

export function useProfile() {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useQuery({
    queryKey: queryKeys.profile(userId),
    enabled: Boolean(userId),
    queryFn: () => api<ProfileBundle>('GET', '/profile'),
  });
}

export function useAcceptTerms() {
  const qc = useQueryClient();
  const { session } = useAuth();
  return useMutation({
    mutationFn: () => api('POST', '/profile/accept-terms', { terms: TERMS_VERSION, privacy: PRIVACY_VERSION, adult: true }),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.profile(session?.user.id ?? '') }),
  });
}

/** Saves the answers given so far and marks the introduction as done. */
export function useCompleteOnboarding() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useMutation({
    mutationFn: (input: Omit<OnboardingInput, 'firstTask'>) => {
      const name = input.displayName.trim();
      return api('PATCH', '/profile', {
        preferences: {
          timezone: deviceTimeZone(),
          life_areas: input.lifeAreas,
          challenge: input.challenge,
          address_form: input.addressForm,
        },
        profile: { onboarding_done: true, ...(name && { display_name: name }) },
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.profile(userId) }),
  });
}

export function useUpdateDisplayName() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useMutation({
    mutationFn: (displayName: string) => api('PATCH', '/profile', { profile: { display_name: displayName.trim() || null } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.profile(userId) }),
  });
}

/** Display, form of address and AI: shown at once, and taken back if the server did not save. */
export function useUpdatePreferences() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const key = queryKeys.profile(session?.user.id ?? '');
  return useMutation({
    mutationFn: (change: Partial<Pick<Preferences, 'theme' | 'address_form' | 'ai_enabled' | 'proactive_enabled' | 'reminders_enabled'>>) => api('PATCH', '/profile', { preferences: change }),
    onMutate: async (change) => {
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<ProfileBundle>(key);
      if (before) qc.setQueryData<ProfileBundle>(key, { ...before, preferences: { ...before.preferences, ...change } });
      return { before };
    },
    onError: (_err, _change, context) => {
      if (context?.before) qc.setQueryData(key, context.before);
    },
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: key }),
        qc.invalidateQueries({ queryKey: queryKeys.aiStatus(session?.user.id ?? '') }),
      ]),
  });
}
