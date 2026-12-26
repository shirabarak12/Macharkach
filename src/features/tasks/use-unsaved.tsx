import { useEffect, useRef } from 'react';
import { useBlocker } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { DialogShell } from '@/components/ui/dialog';
import { useSay } from '@/features/profile/use-say';

const TEXT = {
  task: { title: { one: 'עוד לא שמרת את המשימה', plural: 'עוד לא שמרתם את המשימה' }, save: 'שמירת המשימה' },
  event: { title: { one: 'עוד לא שמרת את האירוע', plural: 'עוד לא שמרתם את האירוע' }, save: 'שמירת האירוע' },
  hours: { title: { one: 'עוד לא שמרת את השעות', plural: 'עוד לא שמרתם את השעות' }, save: 'שמירת השעות' },
  note: { title: { one: 'עוד לא שמרת את הפתק', plural: 'עוד לא שמרתם את הפתק' }, save: 'שמירת הפתק' },
  suggestions: { title: { one: 'עוד לא שמרת את מה ששינית בהצעות', plural: 'עוד לא שמרתם את מה ששיניתם בהצעות' }, save: 'אישור ושמירה' },
} as const;

/**
 * Asks before leaving something that was written but not saved. Closing or reloading the tab shows the browser's own question.
 * Call `release()` right before leaving on purpose, e.g. after saving.
 */
export function useUnsaved(dirty: boolean, onSave: () => void, what: keyof typeof TEXT = 'task') {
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
    <DialogShell open={blocker.state === 'blocked'} title={say(TEXT[what].title)} onCancel={stay}>
      <p className="m-0 mb-s4">ביציאה בלי שמירה, מה שנכתב כאן יימחק.</p>
      <div className="grid gap-s2">
        <Button
          variant="primary"
          onClick={() => {
            stay();
            onSave();
          }}
        >
          {TEXT[what].save}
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
