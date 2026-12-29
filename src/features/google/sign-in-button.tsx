import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ErrorNotice, InfoNotice } from '@/components/ui/status';
import { api } from '@/lib/api';
import { googleResult } from '@shared/google';
import { useGoToGoogle } from './api';

/** On the sign-in screen, only when the system has a Google project. */
export function GoogleSignIn() {
  const [params] = useSearchParams();
  const result = googleResult(params.get('google'));
  const available = useQuery({ queryKey: ['google-available'], queryFn: () => api<{ available: boolean }>('GET', '/google/available') }).data?.available;
  const go = useGoToGoogle('login');
  return (
    <>
      {result === 'cancelled' ? (
        <InfoNotice>הכניסה עם Google בוטלה.</InfoNotice>
      ) : result === 'unknown' ? (
        <InfoNotice>כדי להיכנס עם Google, נכנסים פעם אחת עם מייל וסיסמה, ומפעילים את זה בהגדרות, תחת Google.</InfoNotice>
      ) : (
        (result || go.isError) && <ErrorNotice>לא הצלחנו להשלים את הכניסה עם Google. אפשר לנסות שוב, או להיכנס עם מייל וסיסמה.</ErrorNotice>
      )}
      {available && (
        <Button variant="outline" full loading={go.isPending} onClick={() => go.mutate()}>
          כניסה עם Google
        </Button>
      )}
    </>
  );
}
