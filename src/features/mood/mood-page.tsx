import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronRight, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { dayText } from '@/features/calendar/view';
import { useSay } from '@/features/profile/use-say';
import { useToday } from '@/features/tasks/use-today';
import { moodText, type MoodCheck } from '@shared/mood';
import { utcToZoned } from '@shared/zoned';
import { useMoodMutations, useMoods } from './api';
import { MoodForm } from './mood-form';

/** S13: a new report, and the private history. */
export function MoodPage() {
  const say = useSay();
  const navigate = useNavigate();
  return (
    <div className="grid gap-s5 max-w-[640px]">
      <Link to="/" className="inline-flex items-center gap-s1 min-h-touch no-underline text-text font-bold w-fit">
        <ChevronRight className="size-5" aria-hidden={true} />
        חזרה למסך הבית
      </Link>
      <h1 className="text-title">מצב רוח ועומס</h1>
      <p className="m-0">
        לא חובה. הדיווח האחרון של היום משפיע רק על ההצעה לסדר היום.{' '}
        {say({ female: 'רק את רואה אותו.', male: 'רק אתה רואה אותו.', plural: 'רק אתם רואים אותו.' })}
      </p>
      <div className="bg-panel border border-divider rounded-lg p-s4">
        <MoodForm onSkip={() => navigate('/')} />
      </div>
      <History />
    </div>
  );
}

function History() {
  const { tz, today } = useToday();
  const list = useMoods();
  const { remove } = useMoodMutations();
  const toast = useToast();
  const [asking, setAsking] = useState<MoodCheck | 'all' | null>(null);
  if (list.isPending) return <Loading />;
  if (list.isError) return <ErrorNotice onRetry={() => void list.refetch()}>לא הצלחנו לטעון את הדיווחים.</ErrorNotice>;
  if (!list.data.length) return null;
  const when = (m: MoodCheck) => `${m.local_day === today ? 'היום' : dayText(m.local_day)} ${utcToZoned(m.created_at, tz).time}`;
  const confirm = () => {
    remove.mutate(asking === 'all' ? null : (asking?.id ?? null), {
      onSuccess: () => toast.show({ text: 'נמחק.' }),
      onError: () => toast.show({ text: 'לא הצלחנו למחוק. אפשר לנסות שוב.' }),
    });
    setAsking(null);
  };
  return (
    <section aria-labelledby="mood-history" className="grid gap-s3 min-w-0">
      <h2 id="mood-history" className="text-sub">
        הדיווחים הקודמים
      </h2>
      <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg" data-testid="mood-history">
        {list.data.map((m) => (
          <li key={m.id} className="flex items-center gap-s2 px-s4 py-s2 border-b border-divider last:border-b-0">
            <div className="flex-1 min-w-0">
              <p className="m-0">{moodText(m)}</p>
              <p className="m-0 text-xs text-secondary">{when(m)}</p>
            </div>
            <button
              type="button"
              aria-label={`מחיקת הדיווח: ${when(m)}`}
              onClick={() => setAsking(m)}
              className="grid place-items-center size-touch shrink-0 rounded-md bg-transparent border-0 text-secondary cursor-pointer hover:text-danger"
            >
              <Trash2 className="size-5" aria-hidden={true} />
            </button>
          </li>
        ))}
      </ul>
      <Button variant="danger" className="w-fit" onClick={() => setAsking('all')}>
        מחיקת כל הדיווחים
      </Button>
      <ConfirmDialog
        open={asking !== null}
        title={asking === 'all' ? 'למחוק את כל הדיווחים?' : 'למחוק את הדיווח הזה?'}
        confirmLabel="מחיקה"
        danger
        onConfirm={confirm}
        onCancel={() => setAsking(null)}
      >
        <p className="m-0">אי אפשר לשחזר דיווח שנמחק. המשימות והיומן לא משתנים.</p>
      </ConfirmDialog>
    </section>
  );
}
