import { useRegisterSW } from 'virtual:pwa-register/react';
import { Button } from '@/components/ui/button';

/** Asks before activating a new version, so nothing being typed is lost (architecture §13). */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();
  if (!needRefresh) return null;
  return (
    <div
      role="status"
      className="fixed bottom-[96px] md:bottom-s6 inset-x-s4 md:inset-x-auto md:end-s6 z-50 bg-panel border border-control-border rounded-lg p-s4 grid gap-s3 shadow-[var(--shadow-dialog)] max-w-[360px]"
    >
      <p className="m-0">יש גרסה חדשה של מחרכך.</p>
      <div className="flex gap-s2">
        <Button variant="primary" onClick={() => void updateServiceWorker(true)}>
          עדכון עכשיו
        </Button>
        <Button variant="outline" onClick={() => setNeedRefresh(false)}>
          אחר כך
        </Button>
      </div>
    </div>
  );
}
