import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/auth-context';
import { supabase } from '@/lib/supabase';
import { takePendingConsent } from '@/lib/consent';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { buttonClasses } from '@/components/ui/button';
import { PRIVACY_VERSION, TERMS_VERSION } from '@shared/legal';
import { readAuthUrlError } from './url-error';

/** /auth/callback: returns from Google sign-in or from the email confirmation link. */
export function CallbackPage() {
  const { session, loading } = useAuth();
  const navigate = useNavigate();
  const [urlError] = useState(() => readAuthUrlError());
  const handled = useRef(false);

  useEffect(() => {
    if (loading || !session || handled.current) return;
    handled.current = true;
    void (async () => {
      if (takePendingConsent()) {
        // Consent ticked on S01 before Google sign-up. If this fails, onboarding asks again.
        await supabase.rpc('accept_terms', {
          p_terms_version: TERMS_VERSION,
          p_privacy_version: PRIVACY_VERSION,
          p_adult: true,
        });
      }
      navigate('/', { replace: true });
    })();
  }, [loading, session, navigate]);

  if (loading || (session && !urlError)) return <Loading label="מתחברים…" />;

  return (
    <main className="p-s6 max-w-[420px] mx-auto grid gap-s4">
      <h1 className="text-title">ההתחברות לא הושלמה</h1>
      <ErrorNotice>
        הקישור לא תקין, פג תוקפו או נפתח בדפדפן אחר. אפשר לנסות להתחבר שוב.
      </ErrorNotice>
      <Link to="/auth" className={buttonClasses('primary', true)}>
        חזרה להתחברות
      </Link>
    </main>
  );
}
