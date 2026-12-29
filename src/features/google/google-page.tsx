import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { ErrorNotice, InfoNotice, Loading, SuccessNotice } from '@/components/ui/status';
import { BackToSettings } from '@/features/settings/back-link';
import { googleResult, type GoogleResult, type GoogleStatus } from '@shared/google';
import { useGoogle, useGoToGoogle, useLeaveGoogle } from './api';
import { GoogleState } from './google-state';

const NOT_DONE = 'לא הצלחנו להשלים את זה מול Google. אפשר לנסות שוב.';

/** S16 → Google: the calendar (FR05) and signing in (FR01). Two separate permissions. */
export function GooglePage() {
  const google = useGoogle();
  const [params, setParams] = useSearchParams();
  const result = googleResult(params.get('result'));
  const status = google.data;
  const forget = () => setParams({}, { replace: true });
  return (
    <div className="grid gap-s5 max-w-[640px]">
      <BackToSettings />
      <h1 className="text-title">Google</h1>
      {google.isError ? (
        <ErrorNotice onRetry={() => void google.refetch()}>לא הצלחנו לטעון את מצב החיבור.</ErrorNotice>
      ) : !status ? (
        <Loading />
      ) : (
        <>
          {result && <Result result={result} status={status} />}
          {!status.available && <InfoNotice>החיבור ל-Google עוד לא נפתח במערכת הזאת. היומן, המשימות וכל השאר עובדים גם בלעדיו.</InfoNotice>}
          {(status.available || status.calendar) && <CalendarCard status={status} onAct={forget} />}
          {(status.available || status.signIn) && <SignInCard status={status} onAct={forget} />}
        </>
      )}
    </div>
  );
}

/** What happened at Google. "Connected" is said only when it really is, and the state of the events has its own place. */
function Result({ result, status }: { result: GoogleResult; status: GoogleStatus }) {
  if (result === 'connected') return status.calendar?.synced_at ? <SuccessNotice>היומן מחובר, והאירועים מ-Google מופיעים במחרכך.</SuccessNotice> : null;
  if (result === 'linked') return status.signIn ? <SuccessNotice>מעכשיו אפשר להיכנס לחשבון הזה גם עם Google.</SuccessNotice> : null;
  if (result === 'cancelled') return <InfoNotice>החיבור בוטל, ושום דבר לא השתנה.</InfoNotice>;
  if (result === 'taken') return <ErrorNotice>חשבון Google הזה כבר משמש לכניסה לחשבון אחר במחרכך.</ErrorNotice>;
  if (result === 'no_calendar')
    return (
      <ErrorNotice>
        היומן לא חובר, כי ההרשאה לראות אירועים לא סומנה במסך של Google. אפשר לנסות שוב, ולסמן אותה שם.
      </ErrorNotice>
    );
  return <ErrorNotice>{NOT_DONE}</ErrorNotice>;
}

type CardProps = { status: GoogleStatus; onAct: () => void };
const card = 'bg-panel border border-divider rounded-lg p-s4 grid gap-s3';

function CalendarCard({ status, onAct }: CardProps) {
  const connect = useGoToGoogle('connect');
  const disconnect = useLeaveGoogle('disconnect');
  const [asking, setAsking] = useState(false);
  const { calendar } = status;
  return (
    <section aria-labelledby="google-calendar" className={card}>
      <h2 id="google-calendar" className="text-card">
        יומן Google
      </h2>
      {calendar ? (
        <>
          <p className="m-0">
            מחובר: <bdi>{calendar.email}</bdi>
          </p>
          <GoogleState />
          <p className="m-0 text-sm text-secondary">
            מופיעים אירועים מהיומן הראשי, מחודשיים אחורה ועד שנה קדימה. הם לקריאה בלבד: משנים אותם רק ב-Google.
          </p>
          <Button variant="danger" className="w-fit" onClick={() => setAsking(true)}>
            ניתוק היומן
          </Button>
        </>
      ) : (
        <>
          <p className="m-0">
            האירועים מ-Google יופיעו ביומן של מחרכך, והתכנון לא ישבץ משימות על השעות שלהם. מחרכך רק קוראת: היא לא יכולה להוסיף, לשנות או למחוק שם דבר.
          </p>
          <Button
            variant="primary"
            className="w-fit"
            loading={connect.isPending}
            onClick={() => {
              onAct();
              connect.mutate();
            }}
          >
            חיבור יומן Google
          </Button>
        </>
      )}
      {(connect.isError || disconnect.isError) && <ErrorNotice>{NOT_DONE}</ErrorNotice>}
      {disconnect.data && !calendar && (
        <SuccessNotice>
          היומן נותק, והאירועים מ-Google הוסרו ממחרכך. ב-Google לא השתנה דבר.
          {!disconnect.data.revoked && ' לא הצלחנו להודיע ל-Google על הניתוק, ואפשר להסיר את הגישה גם בהגדרות של חשבון Google.'}
        </SuccessNotice>
      )}
      <ConfirmDialog
        open={asking}
        title="לנתק את יומן Google?"
        confirmLabel="ניתוק"
        cancelLabel="להשאיר מחובר"
        danger
        busy={disconnect.isPending}
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          onAct();
          disconnect.mutate(undefined, { onSettled: () => setAsking(false) });
        }}
      >
        האירועים מ-Google ייעלמו רק ממחרכך. ביומן Google הם יישארו כמו שהם.
      </ConfirmDialog>
    </section>
  );
}

function SignInCard({ status, onAct }: CardProps) {
  const link = useGoToGoogle('link');
  const unlink = useLeaveGoogle('unlink');
  return (
    <section aria-labelledby="google-sign-in" className={card}>
      <h2 id="google-sign-in" className="text-card">
        כניסה עם Google
      </h2>
      <p className="m-0">
        {status.signIn
          ? 'אפשר להיכנס לחשבון הזה גם עם Google. הכניסה עם מייל וסיסמה ממשיכה לעבוד.'
          : 'אחרי חיבור חד-פעמי אפשר להיכנס למחרכך בלחיצה אחת, בלי לכתוב סיסמה.'}
      </p>
      <Button
        variant={status.signIn ? 'outline' : 'primary'}
        className="w-fit"
        loading={link.isPending || unlink.isPending}
        onClick={() => {
          onAct();
          if (status.signIn) unlink.mutate();
          else link.mutate();
        }}
      >
        {status.signIn ? 'ביטול הכניסה עם Google' : 'הפעלת כניסה עם Google'}
      </Button>
      {(link.isError || unlink.isError) && <ErrorNotice>{NOT_DONE}</ErrorNotice>}
    </section>
  );
}
