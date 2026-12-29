/** What the screens know about the connection to Google. */
export type GoogleStatus = {
  /** The system has a Google project. Without one there is nothing to connect to. */
  available: boolean;
  /** This account can also be entered with Google. */
  signIn: boolean;
  calendar: { email: string; state: 'active' | 'expired'; failed: boolean; synced_at: string | null } | null;
};

/** How a visit to Google ended. It comes back in the address of the screen. */
export const GOOGLE_RESULTS = ['connected', 'linked', 'cancelled', 'no_calendar', 'taken', 'unknown', 'failed'] as const;
export type GoogleResult = (typeof GOOGLE_RESULTS)[number];
export const googleResult = (value: string | null): GoogleResult | null => GOOGLE_RESULTS.find((r) => r === value) ?? null;
