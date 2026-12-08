// Maps auth provider errors to generic Hebrew messages.
// Never reveal whether an email is registered (no account enumeration, architecture §7).

export type AuthAction = 'signIn' | 'signUp' | 'reset' | 'updatePassword' | 'oauth' | 'signOut';

const GENERIC: Record<AuthAction, string> = {
  signIn: 'לא הצלחנו להתחבר. כדאי לבדוק את המייל והסיסמה ולנסות שוב.',
  signUp: 'לא הצלחנו להשלים את ההרשמה. אפשר לנסות שוב בעוד רגע.',
  reset: 'לא הצלחנו לשלוח את הבקשה. אפשר לנסות שוב בעוד רגע.',
  updatePassword: 'לא הצלחנו לעדכן את הסיסמה. ייתכן שהקישור פג תוקף. אפשר לבקש קישור חדש.',
  oauth: 'ההתחברות עם Google לא הושלמה. אפשר לנסות שוב.',
  signOut: 'ההתנתקות לא הושלמה בשרת, אבל המידע נוקה מהמכשיר הזה.',
};

export function authErrorMessage(action: AuthAction, error: unknown): string {
  const status = typeof error === 'object' && error !== null && 'status' in error ? Number(error.status) : 0;
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  if (status === 429 || code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit') {
    return 'היו יותר מדי ניסיונות. אפשר לנסות שוב בעוד כמה דקות.';
  }
  if (code === 'weak_password') return 'הסיסמה חלשה מדי. כדאי לבחור סיסמה ארוכה יותר.';
  if (code === 'email_not_confirmed' && action === 'signIn') {
    // Same generic wording; confirmation hint is safe only after a successful password check.
    return 'צריך לאשר את כתובת המייל דרך הקישור שנשלח אליך, ואז להתחבר.';
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'אין חיבור לאינטרנט. אפשר לנסות שוב כשהחיבור יחזור.';
  }
  return GENERIC[action];
}
