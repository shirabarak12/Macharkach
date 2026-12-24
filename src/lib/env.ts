export const env = {
  supportEmail: (import.meta.env.VITE_SUPPORT_EMAIL ?? '').trim(),
};

export const buildInfo = {
  version: __APP_VERSION__,
  commit: __APP_COMMIT__,
  date: __APP_BUILD_DATE__,
};
