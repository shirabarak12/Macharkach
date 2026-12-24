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

/** Saves onboarding answers (or only marks it done when skipped). */
export function useCompleteOnboarding() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useMutation({
    mutationFn: (input: OnboardingInput | null) => {
      const name = input?.displayName.trim();
      return api('PATCH', '/profile', {
        preferences: {
          timezone: deviceTimeZone(),
          ...(input && { life_areas: input.lifeAreas, challenge: input.challenge }),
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
