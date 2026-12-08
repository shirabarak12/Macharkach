import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { supabase } from '@/lib/supabase';
import { supabaseConfigured } from '@/lib/env';
import { rememberPendingConsent } from '@/lib/consent';
import { Button } from '@/components/ui/button';
import { CheckboxField, TextField } from '@/components/ui/field';
import { ErrorNotice, InfoNotice, SuccessNotice } from '@/components/ui/status';
import { signInSchema, signUpSchema, consentSchema, type SignInInput, type SignUpInput } from '@shared/contracts';
import { authErrorMessage } from '@shared/auth-errors';
import { PRIVACY_VERSION, TERMS_VERSION } from '@shared/legal';
import { deviceTimeZone } from '@shared/dates';
import { BrandHeader } from './brand-header';
import { AiPrivacyNote } from './ai-privacy-note';
import { GoogleIcon } from './google-icon';

type Mode = 'signIn' | 'signUp';

const callbackUrl = () => `${window.location.origin}/auth/callback`;

export function AuthPage() {
  const [mode, setMode] = useState<Mode>('signIn');
  return (
    <main className="min-h-dvh grid place-items-start md:place-items-center p-s4">
      <div className="w-full max-w-[420px] mx-auto grid gap-s5 py-s6">
        <BrandHeader />
        <h1 className="text-title text-center">{mode === 'signIn' ? 'שמחים לראות אותך' : 'נעים להכיר!'}</h1>
        {!supabaseConfigured && (
          <InfoNotice>החיבור לשרת עוד לא הוגדר בסביבה הזאת, ולכן אי אפשר עדיין להתחבר או להירשם.</InfoNotice>
        )}
        <div role="group" aria-label="בחירת פעולה" className="grid grid-cols-2 gap-s2 bg-panel border border-divider rounded-md p-s1">
          {(['signIn', 'signUp'] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={
                'min-h-touch rounded-sm font-bold cursor-pointer border-0 ' +
                (mode === m ? 'bg-lavender text-ink' : 'bg-transparent text-text')
              }
            >
              {m === 'signIn' ? 'התחברות' : 'הרשמה'}
            </button>
          ))}
        </div>
        {mode === 'signIn' ? <SignInForm /> : <SignUpForm />}
      </div>
    </main>
  );
}

function GoogleButton({ onBeforeRedirect, label }: { onBeforeRedirect?: () => boolean; label: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setError(null);
    if (onBeforeRedirect && !onBeforeRedirect()) return;
    setBusy(true);
    const { error: err } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: callbackUrl() },
    });
    if (err) {
      setBusy(false);
      setError(authErrorMessage('oauth', err));
    }
  };
  return (
    <div className="grid gap-s2">
      <Button variant="outline" full loading={busy} onClick={() => void start()}>
        <GoogleIcon />
        {label}
      </Button>
      {error && <ErrorNotice>{error}</ErrorNotice>}
    </div>
  );
}

function Divider() {
  return (
    <div className="flex items-center gap-s3 text-sm text-secondary" aria-hidden="true">
      <span className="flex-1 border-t border-divider" />
      או באמצעות מייל
      <span className="flex-1 border-t border-divider" />
    </div>
  );
}

function SignInForm() {
  const [error, setError] = useState<string | null>(null);
  const form = useForm<SignInInput>({ resolver: zodResolver(signInSchema), defaultValues: { email: '', password: '' } });
  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    const { error: err } = await supabase.auth.signInWithPassword(values);
    if (err) setError(authErrorMessage('signIn', err));
    // On success the auth listener redirects (RedirectIfSignedIn).
  });
  const { errors, isSubmitting } = form.formState;
  return (
    <div className="grid gap-s4">
      <GoogleButton label="המשך עם Google" />
      <Divider />
      <form noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-s4" aria-label="התחברות במייל">
        <TextField label="אימייל" type="email" autoComplete="email" dir="ltr" required error={errors.email?.message} {...form.register('email')} />
        <TextField label="סיסמה" type="password" autoComplete="current-password" dir="ltr" required error={errors.password?.message} {...form.register('password')} />
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <Button type="submit" variant="primary" full loading={isSubmitting}>
          התחברות
        </Button>
        <Link to="/auth/reset" className="text-center min-h-touch grid place-items-center">
          שכחת סיסמה?
        </Link>
      </form>
    </div>
  );
}

function SignUpForm() {
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const form = useForm<SignUpInput>({
    resolver: zodResolver(signUpSchema),
    defaultValues: { email: '', password: '', acceptTerms: false as unknown as true, adult: false as unknown as true },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async ({ email, password }) => {
    setError(null);
    const { error: err } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: callbackUrl(),
        data: {
          terms_version: TERMS_VERSION,
          privacy_version: PRIVACY_VERSION,
          adult_confirmed: true,
          timezone: deviceTimeZone(),
        },
      },
    });
    if (err) {
      setError(authErrorMessage('signUp', err));
      return;
    }
    // Same message whether or not the address already has an account (no enumeration).
    setSent(true);
  });

  // Google sign-up also requires the consents before leaving the page.
  const checkConsentForGoogle = () => {
    const values = form.getValues();
    const parsed = consentSchema.safeParse({ acceptTerms: values.acceptTerms, adult: values.adult });
    if (!parsed.success) {
      void form.trigger(['acceptTerms', 'adult']);
      return false;
    }
    rememberPendingConsent();
    return true;
  };

  if (sent) {
    return (
      <SuccessNotice>
        כמעט סיימנו! אם הכתובת תקינה, שלחנו אליה מייל עם קישור לאישור החשבון. אחרי האישור אפשר להתחבר.
      </SuccessNotice>
    );
  }

  const consents = (
    <fieldset className="grid gap-s1 border-0 p-0 m-0">
      <legend className="font-bold mb-s1">לפני שמתחילים</legend>
      <CheckboxField
        label={
          <>
            אני מסכים/ה ל<Link to="/legal/terms" target="_blank">תנאי השימוש</Link> ול
            <Link to="/legal/privacy" target="_blank">מדיניות הפרטיות</Link>
          </>
        }
        error={errors.acceptTerms?.message}
        {...form.register('acceptTerms')}
      />
      <CheckboxField label="אני בן/בת 18 ומעלה" error={errors.adult?.message} {...form.register('adult')} />
    </fieldset>
  );

  return (
    <div className="grid gap-s4">
      {consents}
      <AiPrivacyNote />
      <GoogleButton label="הרשמה עם Google" onBeforeRedirect={checkConsentForGoogle} />
      <Divider />
      <form noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-s4" aria-label="הרשמה במייל">
        <TextField label="אימייל" type="email" autoComplete="email" dir="ltr" required error={errors.email?.message} {...form.register('email')} />
        <TextField
          label="סיסמה"
          type="password"
          autoComplete="new-password"
          dir="ltr"
          required
          hint="לפחות 8 תווים"
          error={errors.password?.message}
          {...form.register('password')}
        />
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <Button type="submit" variant="primary" full loading={isSubmitting}>
          הרשמה
        </Button>
      </form>
    </div>
  );
}
