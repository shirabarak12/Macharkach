import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/status';
import { useToday } from '@/features/tasks/use-today';
import { momentText } from '@shared/groups';
import { useGoogle, useGoToGoogle, useRefreshGoogle } from './api';

const TRY_AGAIN = 'משהו השתבש בדרך ל-Google. אפשר לנסות שוב.';

/** Whether the events from Google can be trusted now. Says nothing when Google is not connected. */
export function GoogleState({ onlyProblems = false }: { onlyProblems?: boolean }) {
  const { tz, today } = useToday();
  const calendar = useGoogle().data?.calendar;
  const connect = useGoToGoogle('connect');
  const refresh = useRefreshGoogle();
  if (!calendar) return null;
  const last = calendar.synced_at ? momentText(calendar.synced_at, tz, today) : null;

  if (calendar.state === 'expired') {
    return (
      <div className="grid gap-s2" data-testid="google-state">
        <ErrorNotice>
          ההרשאה ליומן Google פגה, ולכן האירועים משם לא מתעדכנים{last && ` (עדכון אחרון: ${last})`}. צריך להתחבר מחדש.
        </ErrorNotice>
        <Button variant="primary" className="w-fit" loading={connect.isPending} onClick={() => connect.mutate()}>
          התחברות מחדש ל-Google
        </Button>
        {connect.isError && <ErrorNotice>{TRY_AGAIN}</ErrorNotice>}
      </div>
    );
  }
  if (calendar.failed || refresh.isError) {
    return (
      <div data-testid="google-state">
        <ErrorNotice onRetry={() => refresh.mutate(true)}>
          לא הצלחנו לעדכן את האירועים מ-Google. {last ? `מוצג מה שהיה בעדכון האחרון: ${last}.` : 'הם עוד לא מופיעים ביומן.'}
        </ErrorNotice>
      </div>
    );
  }
  if (onlyProblems) return null;
  return (
    <div className="flex flex-wrap items-center gap-s2 text-sm text-secondary" data-testid="google-state">
      <span role="status">{last ? `יומן Google עודכן: ${last}` : 'יומן Google מתעדכן…'}</span>
      <Button variant="ghost" loading={refresh.isPending} onClick={() => refresh.mutate(true)}>
        <RefreshCw className="size-5" aria-hidden={true} />
        רענון Google
      </Button>
    </div>
  );
}
