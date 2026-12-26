// Maps sign-in and sign-up errors to generic Hebrew messages.
// Never reveal whether an email is registered (no account enumeration, architecture §7).

export type AuthAction = 'signIn' | 'signUp';

const GENERIC: Record<AuthAction, string> = {
  signIn: 'לא הצלחנו להתחבר. כדאי לבדוק את המייל והסיסמה ולנסות שוב.',
  signUp: 'לא הצלחנו להשלים את ההרשמה. אפשר לנסות שוב בעוד רגע.',
};

export function authErrorMessage(action: AuthAction, error: unknown): string {
  const status = typeof error === 'object' && error !== null && 'status' in error ? Number(error.status) : 0;
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  if (status === 429) {
    return 'היו יותר מדי ניסיונות. אפשר לנסות שוב בעוד כמה דקות.';
  }
  if (code === 'server_unreachable') {
    return 'עוד רגע מתחברים. הפרטים שכתבת נשארו כאן, ואפשר ללחוץ שוב בעוד כמה שניות.';
  }
  return GENERIC[action];
}
