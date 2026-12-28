/** The same server runs in two places: on this computer (Docker) and on the internet (Vercel). */
export const isOnline = (): boolean => process.env.VERCEL === '1';

export const SECURITY_HEADERS: Record<string, string> = {
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};
export const HTTPS_ONLY = { 'strict-transport-security': 'max-age=31536000' };

/** The accounts of an online system are open to anyone who guesses, so their passwords are chosen, long and different. */
export function onlineSettingsProblem(env: NodeJS.ProcessEnv): string | null {
  const { ADMIN_PASSWORD: admin = '', DEMO_PASSWORD: demo = '' } = env;
  if (admin.length < 10 || demo.length < 10) return 'ADMIN_PASSWORD and DEMO_PASSWORD must have at least 10 characters each';
  if (admin === demo) return 'ADMIN_PASSWORD and DEMO_PASSWORD must be different';
  return null;
}
