import { useSyncExternalStore } from 'react';

function subscribe(cb: () => void) {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

export function OfflineBanner() {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  if (online) return null;
  return (
    <div role="status" className="bg-butter text-ink text-sm px-s4 py-s2 text-center">
      אין חיבור לאינטרנט. אפשר לצפות במסכים שכבר נטענו, אבל שמירה תחזור כשהחיבור יחזור.
    </div>
  );
}
