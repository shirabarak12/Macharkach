import { PRIVACY_VERSION, TERMS_VERSION } from '@shared/legal';
import type { Profile } from './database.types';

const PENDING_KEY = 'macharkach.pendingConsent';

/** Consent is valid when 18+ is confirmed and the current terms/privacy versions were accepted. */
export function hasValidConsent(profile: Pick<Profile, 'adult_confirmed_at' | 'terms_version' | 'privacy_version' | 'terms_accepted_at' | 'privacy_accepted_at'>): boolean {
  return Boolean(
    profile.adult_confirmed_at &&
      profile.terms_accepted_at &&
      profile.privacy_accepted_at &&
      profile.terms_version === TERMS_VERSION &&
      profile.privacy_version === PRIVACY_VERSION,
  );
}

/** Google sign-up: the consent ticked on S01 survives the OAuth redirect in this tab only. */
export function rememberPendingConsent(): void {
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({ terms: TERMS_VERSION, privacy: PRIVACY_VERSION }));
}

export function takePendingConsent(): boolean {
  const raw = sessionStorage.getItem(PENDING_KEY);
  sessionStorage.removeItem(PENDING_KEY);
  if (!raw) return false;
  try {
    const v = JSON.parse(raw) as { terms?: string; privacy?: string };
    return v.terms === TERMS_VERSION && v.privacy === PRIVACY_VERSION;
  } catch {
    return false;
  }
}

export function clearLocalAppData(): void {
  sessionStorage.removeItem(PENDING_KEY);
  // Remove anything this app stored locally, except Supabase's own auth keys (removed by signOut).
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('macharkach.')) localStorage.removeItem(key);
  }
}
