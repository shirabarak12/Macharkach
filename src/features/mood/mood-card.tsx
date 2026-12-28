import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/app/auth-context';
import { buttonClasses } from '@/components/ui/button';
import { useSay } from '@/features/profile/use-say';
import { useToday } from '@/features/tasks/use-today';
import { moodText } from '@shared/mood';
import { useMoods } from './api';
import { MoodForm } from './mood-form';

/** On home: a report for today. Skipping hides the question until tomorrow, on this device. */
export function MoodCard() {
  const { today } = useToday();
  const say = useSay();
  const key = `macharkach.mood-skipped.${useAuth().session?.user.id ?? ''}`; // cleared at sign-out, like the other "macharkach." keys
  const [skipped, setSkipped] = useState(() => localStorage.getItem(key));
  const list = useMoods();
  if (!list.data) return null; // never in the way of the rest of the screen
  const last = list.data.find((m) => m.local_day === today);
  return (
    <section aria-labelledby="mood-title" className="grid gap-s2" data-testid="mood-card">
      <h2 id="mood-title" className="text-sub">
        איך היום?
      </h2>
      {last || skipped === today ? (
        <div className="flex flex-wrap items-center justify-between gap-s2 bg-panel border border-divider rounded-lg p-s4">
          <p className="m-0">{last ? moodText(last) : 'אפשר לדווח גם אחר כך.'}</p>
          <Link to="/mood" className={buttonClasses('outline')}>
            {last ? 'עדכון' : 'דיווח'}
          </Link>
        </div>
      ) : (
        <div className="grid gap-s3 bg-panel border border-divider rounded-lg p-s4">
          <p className="m-0 text-sm text-secondary">
            לא חובה. זה עוזר להתאים את ההצעה לסדר היום, {say({ female: 'ורק את רואה את זה.', male: 'ורק אתה רואה את זה.', plural: 'ורק אתם רואים את זה.' })}
          </p>
          <MoodForm
            onSkip={() => {
              localStorage.setItem(key, today);
              setSkipped(today);
            }}
          />
        </div>
      )}
    </section>
  );
}
