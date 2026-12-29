import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuth } from '@/app/auth-context';
import { Button } from '@/components/ui/button';
import { CheckboxField, TextField } from '@/components/ui/field';
import { ErrorNotice } from '@/components/ui/status';
import { env } from '@/lib/env';
import { signInSchema, signUpSchema, type SignInInput, type SignUpInput } from '@shared/contracts';
import { authErrorMessage } from '@shared/auth-errors';
import { GoogleSignIn } from '@/features/google/sign-in-button';
import { BrandHeader } from './brand-header';
import { AiPrivacyNote } from './ai-privacy-note';

type Mode = 'signIn' | 'signUp';

export function AuthPage() {
  const [mode, setMode] = useState<Mode>('signIn');
  return (
    <main className="min-h-dvh grid place-items-start md:place-items-center p-s4">
      <div className="w-full max-w-[420px] mx-auto grid gap-s5 py-s6">
        <BrandHeader />
        <h1 className="text-title text-center">{mode === 'signIn' ? 'שמחים לראות אתכם' : 'נעים להכיר!'}</h1>
        {!env.online && (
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
        )}
        {mode === 'signIn' ? <SignInForm /> : <SignUpForm />}
      </div>
    </main>
  );
}

function SignInForm() {
  const { signIn } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<SignInInput>({ resolver: zodResolver(signInSchema), defaultValues: { email: '', password: '' } });
  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    // On success the session changes and RedirectIfSignedIn leaves this page.
    await signIn(values).catch((err: unknown) => setError(authErrorMessage('signIn', err)));
  });
  const { errors, isSubmitting } = form.formState;
  return (
    <form noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-s4" aria-label="התחברות במייל">
      <TextField label="אימייל" type="email" autoComplete="email" dir="ltr" required error={errors.email?.message} {...form.register('email')} />
      <TextField label="סיסמה" type="password" autoComplete="current-password" dir="ltr" required error={errors.password?.message} {...form.register('password')} />
      {error && <ErrorNotice>{error}</ErrorNotice>}
      <Button type="submit" variant="primary" full loading={isSubmitting}>
        התחברות
      </Button>
      <GoogleSignIn />
      <p className="m-0 text-center text-sm text-secondary">שכחתם את הסיסמה? אפשר לפנות למנהל המערכת.</p>
      {env.online && <p className="m-0 text-center text-sm text-secondary">חשבון חדש מקבלים ממנהל המערכת.</p>}
    </form>
  );
}

function SignUpForm() {
  const { signUp } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<SignUpInput>({
    resolver: zodResolver(signUpSchema),
    defaultValues: { email: '', password: '', acceptTerms: false as unknown as true, adult: false as unknown as true },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    await signUp(values).catch((err: unknown) => setError(authErrorMessage('signUp', err)));
  });

  const consents = (
    <fieldset className="grid gap-s1 border-0 p-0 m-0">
      <legend className="font-bold mb-s1">לפני שמתחילים</legend>
      <CheckboxField
        label={
          <>
            הסכמה ל<Link to="/legal/terms" target="_blank">תנאי השימוש</Link> ול
            <Link to="/legal/privacy" target="_blank">מדיניות הפרטיות</Link>
          </>
        }
        error={errors.acceptTerms?.message}
        {...form.register('acceptTerms')}
      />
      <CheckboxField label="הגיל שלי הוא 18 ומעלה" error={errors.adult?.message} {...form.register('adult')} />
    </fieldset>
  );

  return (
    <div className="grid gap-s4">
      {consents}
      <AiPrivacyNote />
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
