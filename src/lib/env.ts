const url = import.meta.env.VITE_SUPABASE_URL ?? '';
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '';

/** True once real Supabase values are set (not the .env.example placeholders). */
export const supabaseConfigured =
  url.startsWith('https://') || url.startsWith('http://localhost') || url.startsWith('http://127.0.0.1')
    ? !url.includes('your-project-ref') && key.length > 0 && !key.startsWith('your-')
    : false;

export const env = {
  supabaseUrl: supabaseConfigured ? url : 'https://not-configured.invalid',
  supabaseKey: supabaseConfigured ? key : 'not-configured',
  supportEmail: (import.meta.env.VITE_SUPPORT_EMAIL ?? '').trim(),
};

export const buildInfo = {
  version: __APP_VERSION__,
  commit: __APP_COMMIT__,
  date: __APP_BUILD_DATE__,
};
