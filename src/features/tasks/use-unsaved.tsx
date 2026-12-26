import { useEffect, useRef } from 'react';
import { useBlocker } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { DialogShell } from '@/components/ui/dialog';
import { useSay } from '@/features/profile/use-say';

/**
 * Asks before leaving a task that was written but not saved. Closing or reloading the tab shows the browser's own question.
 * Call `release()` right before leaving on purpose, e.g. after saving.
 */
export function useUnsaved(dirty: boolean, onSave: () => void) {
  const say = useSay();
  const released = useRef(false);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      // A session that ended must always reach the sign-in page.
      dirty && !released.current && nextLocation.pathname !== '/auth' && nextLocation.pathname !== currentLocation.pathname,
  );

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const stay = () => blocker.reset?.();
  const dialog = (
    <DialogShell open={blocker.state === 'blocked'} title={say({ one: 'עוד לא שמרת את המשימה', plural: 'עוד לא שמרתם את המשימה' })} onCancel={stay}>
      <p className="m-0 mb-s4">ביציאה בלי שמירה, מה שנכתב כאן יימחק.</p>
      <div className="grid gap-s2">
        <Button
          variant="primary"
          onClick={() => {
            stay();
            onSave();
          }}
        >
          שמירת המשימה
        </Button>
        <Button variant="outline" onClick={stay}>
          להמשיך לכתוב
        </Button>
        <Button variant="danger" onClick={() => blocker.proceed?.()}>
          יציאה בלי לשמור
        </Button>
      </div>
    </DialogShell>
  );
  return {
    dialog,
    release: () => {
      released.current = true;
    },
  };
}
