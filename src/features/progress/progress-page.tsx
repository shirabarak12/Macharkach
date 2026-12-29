import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Flame } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useToday } from '@/features/tasks/use-today';
import { cn } from '@/lib/cn';
import { momentText } from '@shared/groups';
import { daysText, percent, PERIODS, rangeText, type Period, type Progress, type Streak } from '@shared/progress';
import { useProgress, useSummaryMutations } from './api';
import { CountChart } from './count-chart';

/** S14 (FR14): facts about my own tasks. No comparison with anyone, and nothing about what was missed. */
export function ProgressPage() {
  const [period, setPeriod] = useState<Period>('week');
  const progress = useProgress(period);
  return (
    <div className="grid gap-s5 max-w-[640px]">
      <header className="grid gap-s1">
        <h1 className="text-title">התקדמות</h1>
        <p className="m-0 text-secondary">תמונה של התקופה, רק לעיניים שלי.</p>
      </header>
      <fieldset className="border-0 p-0 m-0 min-w-0 flex flex-wrap gap-s2">
        <legend className="sr-only">תקופה</legend>
        {PERIODS.map((p) => (
          <label
            key={p.id}
            className={cn(
              'grid place-items-center min-h-touch px-s4 rounded-full border cursor-pointer',
              p.id === period ? 'bg-lavender text-ink border-text font-bold' : 'bg-panel border-control-border',
              'has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus has-[:focus-visible]:outline-offset-2',
            )}
          >
            <input type="radio" name="period" className="sr-only" checked={p.id === period} onChange={() => setPeriod(p.id)} />
            {p.label}
          </label>
        ))}
      </fieldset>
      {progress.isPending ? (
        <Loading label="טוען את ההתקדמות…" />
      ) : progress.isError ? (
        <ErrorNotice onRetry={() => void progress.refetch()}>לא הצלחנו לטעון את ההתקדמות.</ErrorNotice>
      ) : (
        <PeriodView key={period} period={period} p={progress.data} />
      )}
    </div>
  );
}

function PeriodView({ period, p }: { period: Period; p: Progress }) {
  return (
    <>
      {p.total === 0 ? (
        <p className="bg-panel border border-divider rounded-lg p-s6 text-center m-0">אין מספיק נתונים. המספרים יופיעו כאן כשיהיו משימות עם תאריך בתקופה הזאת.</p>
      ) : (
        <>
          <section aria-labelledby="done-title" className="bg-panel border border-divider rounded-lg p-s4 grid gap-s2" data-testid="completion">
            <h2 id="done-title" className="text-card font-bold">
              משימות שהושלמו
            </h2>
            <p className="m-0 text-brand font-bold">{percent(p.done, p.total)}%</p>
            <p className="m-0">
              {p.done} מתוך {p.total}, {rangeText(p)}
            </p>
            <div aria-hidden="true" className="flex h-3 rounded-full overflow-hidden bar-rest">
              <span className="bg-focus" style={{ width: `${(p.done / p.total) * 100}%` }} />
            </div>
            <p className="m-0 text-sm text-secondary">
              נספרות משימות עם תאריך בתקופה, גם לימים שעוד לא הגיעו. משימה שעברה למועד אחר נשארת בחישוב.
            </p>
          </section>
          <CountChart id="days-title" title={period === 'month' ? 'לפי שבועות' : 'לפי ימים'} first={period === 'month' ? 'שבוע' : 'יום'} rows={p.buckets} />
          <CountChart id="categories-title" title="לפי קטגוריות" first="קטגוריה" rows={p.categories} />
        </>
      )}
      <Postponed items={p.postponed} />
      <StreakCard streak={p.streak} />
      {period !== 'month' && p.total > 0 && <WeeklySummary period={period} p={p} />}
    </>
  );
}

function Postponed({ items }: { items: Progress['postponed'] }) {
  if (!items.length) return null;
  return (
    <section aria-labelledby="postponed-title" className="bg-panel border border-divider rounded-lg p-s4 grid gap-s2" data-testid="postponed">
      <h2 id="postponed-title" className="text-card font-bold">
        עברו למועד אחר: {items.length}
      </h2>
      <p className="m-0 text-sm text-secondary">לא הכול חייב לקרות היום.</p>
      <ul className="list-none m-0 p-0">
        {items.slice(0, 10).map((t) => (
          <li key={t.id} className="border-b border-divider last:border-b-0">
            <Link to={`/tasks/${t.id}`} state={{ from: '/progress' }} className="flex items-center justify-between gap-s3 min-h-touch py-s1 no-underline text-text">
              <span className="min-w-0 break-words">{t.title}</span>
              <span className="shrink-0 text-sm text-secondary">{t.times === 1 ? 'פעם אחת' : t.times === 2 ? 'פעמיים' : `${t.times} פעמים`}</span>
            </Link>
          </li>
        ))}
      </ul>
      {items.length > 10 && <p className="m-0 text-sm text-secondary">מוצגות 10 המשימות הראשונות.</p>}
    </section>
  );
}

/** Only good news: when there is no streak now, only the best one is shown. */
function StreakCard({ streak: { current, best } }: { streak: Streak }) {
  if (!best) return null;
  return (
    <section aria-labelledby="streak-title" data-testid="streak">
      <Card tone="butter" className="grid gap-s1">
        <h2 id="streak-title" className="text-card font-bold flex items-center gap-s2">
          <Flame className="size-5" aria-hidden={true} />
          {current > 0 ? `רצף של ${daysText(current)}` : 'השיא שלי'}
        </h2>
        <p className="m-0">{current > 0 && current === best ? 'זה גם השיא האישי!' : `השיא האישי: ${daysText(best)}.`}</p>
        <p className="m-0 text-sm">יום נספר כשיוצרים, עורכים או משלימים משימה או אירוע, או מאשרים תכנון.</p>
      </Card>
    </section>
  );
}

function WeeklySummary({ period, p }: { period: Period; p: Progress }) {
  const { ask, remove } = useSummaryMutations(period);
  const { tz, today } = useToday();
  const s = p.summary;
  return (
    <section aria-labelledby="summary-title" className="bg-panel border border-divider rounded-lg p-s4 grid gap-s3" data-testid="summary">
      <h2 id="summary-title" className="text-card font-bold">
        סיכום שבועי
      </h2>
      <div aria-live="polite" className="grid gap-s3">
        {s && (
          <>
            <List title="מה היה" items={s.facts} />
            <List title="רעיונות להמשך" items={s.suggestions} />
            <p className="m-0 text-sm text-secondary">
              {s.byAi ? 'סיכום של AI.' : 'סיכום לפי כללים קבועים, בלי AI.'} נכתב {momentText(s.created_at, tz, today)}.
            </p>
          </>
        )}
      </div>
      {!s && <p className="m-0 text-secondary">כמה משפטים על השבוע. ל-AI נשלחים רק מספרים, ימים ושמות של קטגוריות, בלי שמות של משימות.</p>}
      {ask.isError && <ErrorNotice>לא הצלחנו להכין סיכום. אפשר לנסות שוב.</ErrorNotice>}
      {remove.isError && <ErrorNotice>לא הצלחנו למחוק את הסיכום. אפשר לנסות שוב.</ErrorNotice>}
      <div className="flex flex-wrap gap-s2">
        <Button variant={s ? 'outline' : 'primary'} loading={ask.isPending} onClick={() => ask.mutate()}>
          {s ? 'סיכום מעודכן' : 'הכנת סיכום'}
        </Button>
        {s && (
          <Button disabled={ask.isPending} loading={remove.isPending} onClick={() => remove.mutate(p.from)}>
            מחיקת הסיכום
          </Button>
        )}
      </div>
    </section>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="grid gap-s1">
      <h3 className="font-bold">{title}</h3>
      <ul className="m-0 ps-s5 grid gap-s1">
        {items.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </div>
  );
}
