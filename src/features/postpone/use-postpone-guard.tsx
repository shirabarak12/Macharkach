import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChoiceDialog } from '@/components/ui/dialog';
import { POSTPONEMENTS_A_DAY } from '@shared/postpone';
import { postponedToday } from './api';

type Asking = { count: number; taskId: string | null; answer: (goOn: boolean) => void };

/** From the fourth postponement in a day another way is offered first (FR08). It is always possible to go on. */
export function usePostponeGuard() {
  const navigate = useNavigate();
  const [asking, setAsking] = useState<Asking | null>(null);

  /** `adding`: how many postponements this change adds. False: the change must not be saved now. */
  const mayPostpone = async (adding: number, taskId: string | null) => {
    if (!adding) return true;
    const count = await postponedToday().catch(() => 0); // never in the way of saving
    if (count + adding <= POSTPONEMENTS_A_DAY) return true;
    return new Promise<boolean>((answer) => setAsking({ count, taskId, answer }));
  };
  const close = (goOn: boolean) => {
    asking?.answer(goOn);
    setAsking(null);
  };
  const choices = [
    { id: 'plan', label: 'לתכנן את היום מחדש' },
    ...(asking?.taskId ? [{ id: 'steps', label: 'לפרק את המשימה לצעדים קטנים' }] : []),
    { id: 'go', label: 'להמשיך בדחייה' },
  ];
  const dialog = (
    <ChoiceDialog
      open={asking !== null}
      title="רגע לפני הדחייה"
      choices={choices}
      onChoose={(id) => {
        const taskId = asking?.taskId;
        close(id === 'go');
        if (id === 'plan') navigate('/planning');
        if (id === 'steps' && taskId) navigate(`/tasks/${taskId}/steps`);
      }}
      onCancel={() => close(false)}
    >
      <p className="m-0">
        {asking?.count === 0 ? 'אלה הרבה דחיות ביום אחד.' : asking?.count === 1 ? 'היום כבר נדחתה משימה אחת.' : `היום כבר נדחו ${asking?.count ?? 0} משימות.`} זה בסדר גמור, ואולי יעזור לתכנן מחדש או
        לפרק משימה גדולה.
      </p>
    </ChoiceDialog>
  );
  return { mayPostpone, dialog };
}
