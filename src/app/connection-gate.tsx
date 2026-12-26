import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { checkConnection, useConnectionLost } from '@/lib/connection';
import { useAuth } from './auth-context';

const LONG_WAIT_MS = 15_000;

/** While the server does not answer: a calm waiting page at the start, a small line later. Both go away by themselves. */
export function ConnectionGate({ children }: { children: ReactNode }) {
  const lost = useConnectionLost();
  const { loading } = useAuth();
  const queryClient = useQueryClient();
  const wasLost = useRef(false);

  useEffect(() => {
    // Back again: refresh what is on the screen. Open forms keep what was typed.
    if (wasLost.current && !lost) void queryClient.invalidateQueries();
    wasLost.current = lost;
  }, [lost, queryClient]);

  if (lost && loading) return <WaitingPage />;
  return (
    <>
      {lost && (
        <div role="status" className="sticky top-0 z-50 pastel bg-blue px-s4 py-s3 flex items-center justify-center gap-s2">
          <span className="spinner" aria-hidden="true" />
          <span>רגע, מתחברים מחדש. אפשר להישאר כאן, מה שכתבת לא נמחק.</span>
        </div>
      )}
      {children}
    </>
  );
}

function WaitingPage() {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setLong(true), LONG_WAIT_MS);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <main className="min-h-dvh grid place-content-center justify-items-center gap-s4 p-s6 text-center">
      <img src="/logo.png" alt="מחרכך" className="w-[160px] rounded-lg" />
      <h1 className="text-title">עוד רגע מתחילים</h1>
      <div role="status" className="grid justify-items-center gap-s3 max-w-[360px]">
        <span className="spinner" aria-hidden="true" />
        <p className="m-0">
          {long ? 'זה לוקח קצת יותר זמן מהרגיל. אפשר להשאיר את הדף פתוח, או לחזור מאוחר יותר. המשימות שמורות.' : 'הדף ייפתח לבד. בינתיים אפשר לשתות מים או להתמתח.'}
        </p>
      </div>
      {long && (
        <Button variant="outline" onClick={() => void checkConnection()}>
          ניסיון עכשיו
        </Button>
      )}
    </main>
  );
}
