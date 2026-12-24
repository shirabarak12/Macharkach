import { PRIVACY_VERSION, TERMS_VERSION } from '@shared/legal';
import type { Profile } from './types';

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

export function clearLocalAppData(): void {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('macharkach.')) localStorage.removeItem(key);
  }
}
