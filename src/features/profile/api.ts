import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { queryKeys } from '@/lib/query-keys';
import type { Database, Preferences, Profile } from '@/lib/database.types';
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
    queryFn: async (): Promise<ProfileBundle> => {
      const [p, pr] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', userId).single(),
        supabase.from('preferences').select('*').eq('user_id', userId).single(),
      ]);
      if (p.error) throw p.error;
      if (pr.error) throw pr.error;
      return { profile: p.data, preferences: pr.data };
    },
  });
}

export function useAcceptTerms() {
  const qc = useQueryClient();
  const { session } = useAuth();
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('accept_terms', {
        p_terms_version: TERMS_VERSION,
        p_privacy_version: PRIVACY_VERSION,
        p_adult: true,
      });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.profile(session?.user.id ?? '') }),
  });
}

/** Saves onboarding answers (or only marks it done when skipped). */
export function useCompleteOnboarding() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useMutation({
    mutationFn: async (input: OnboardingInput | null) => {
      const prefUpdate: Database['public']['Tables']['preferences']['Update'] = { timezone: deviceTimeZone() };
      if (input) {
        prefUpdate.life_areas = input.lifeAreas;
        prefUpdate.challenge = input.challenge;
      }
      const pr = await supabase.from('preferences').update(prefUpdate).eq('user_id', userId);
      if (pr.error) throw pr.error;

      const name = input?.displayName.trim();
      const p = await supabase
        .from('profiles')
        .update(name ? { display_name: name, onboarding_done: true } : { onboarding_done: true })
        .eq('id', userId);
      if (p.error) throw p.error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.profile(userId) }),
  });
}

export function useUpdateDisplayName() {
  const qc = useQueryClient();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  return useMutation({
    mutationFn: async (displayName: string) => {
      const name = displayName.trim();
      const { error } = await supabase
        .from('profiles')
        .update({ display_name: name || null })
        .eq('id', userId);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.profile(userId) }),
  });
}
