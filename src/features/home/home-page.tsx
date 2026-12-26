import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles, StickyNote } from 'lucide-react';
import { buttonClasses } from '@/components/ui/button';
import { useProfile } from '@/features/profile/api';
import { Card } from '@/components/ui/card';
import { ErrorNotice } from '@/components/ui/status';
import { localDay } from '@shared/dates';
import { pickDailyMessage } from '@shared/inspiration';
import { useSay } from '@/features/profile/use-say';
import { useInspirationPool } from './api';
import { greetingText, hebrewDate } from './greeting';
import { TodayTasks } from './today-tasks';
import { Upcoming } from './upcoming';

/** Re-renders when the local day might have changed (app left open overnight). */
function useNow(intervalMs = 60_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** S03: greeting, daily inspiration, what comes next, today's tasks and quick add. More sections arrive with later milestones. */
export function HomePage() {
  const profile = useProfile();
  const pool = useInspirationPool();
  const now = useNow();
  const say = useSay();
  if (!profile.data) return null; // RequireReady already loaded it.
  const { profile: p, preferences } = profile.data;
  const tz = preferences.timezone;
  const today = localDay(now, tz);
  const message = pool.data ? pickDailyMessage(today, pool.data) : null;

  return (
    <div className="grid gap-s5 max-w-[640px]">
      <header className="grid gap-s1">
        <p className="m-0 text-secondary text-sm">{hebrewDate(now, tz)}</p>
        <h1 className="text-title">{greetingText(now, tz, p.display_name)}</h1>
        <p className="m-0">{say({ female: 'בואי נעשה קצת סדר בחיים.', male: 'בוא נעשה קצת סדר בחיים.', plural: 'בואו נעשה קצת סדר בחיים.' })}</p>
      </header>

      <section aria-labelledby="inspiration-title">
        <Card tone="pistachio" className="grid gap-s1">
          <h2 id="inspiration-title" className="text-sm font-bold">
            {say({ one: 'תזכורת קטנה לעצמך', plural: 'תזכורת קטנה לעצמכם' })}
          </h2>
          {pool.isPending ? (
            <p className="m-0 text-card" role="status">
              טוען את המשפט של היום…
            </p>
          ) : pool.isError ? (
            <ErrorNotice onRetry={() => void pool.refetch()}>לא הצלחנו לטעון את המשפט של היום.</ErrorNotice>
          ) : message ? (
            <p className="m-0 text-card" data-testid="inspiration" data-day={today}>
              {message.text}
            </p>
          ) : (
            <p className="m-0 text-card">היום בלי משפט, אבל עדיין יום טוב להתחיל בו.</p>
          )}
        </Card>
      </section>

      <section aria-labelledby="dump-title">
        <Card tone="lavender" className="grid gap-s3">
          <h2 id="dump-title" className="text-card font-bold">
            תעשה לי סדר
          </h2>
          <p className="m-0">{say({ one: 'הכול בראש? אפשר לכתוב הכול בבת אחת ולקבל רשימה מסודרת לאישור שלך.', plural: 'הכול בראש? אפשר לכתוב הכול בבת אחת ולקבל רשימה מסודרת לאישור שלכם.' })}</p>
          <div className="flex flex-wrap gap-s2">
            <Link to="/brain-dump" className={buttonClasses('primary')}>
              <Sparkles className="size-5" aria-hidden={true} />
              מתחילים לכתוב
            </Link>
            <Link to="/notes" className={buttonClasses('outline')}>
              <StickyNote className="size-5" aria-hidden={true} />
              הפתקים שלי
            </Link>
          </div>
        </Card>
      </section>

      <Upcoming />
      <TodayTasks />
    </div>
  );
}
