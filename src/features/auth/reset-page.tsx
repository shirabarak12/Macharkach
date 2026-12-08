import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/app/auth-context';
import { Button, buttonClasses } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { ErrorNotice, Loading, SuccessNotice } from '@/components/ui/status';
import { newPasswordSchema, resetRequestSchema } from '@shared/contracts';
import { authErrorMessage } from '@shared/auth-errors';
import { BrandHeader } from './brand-header';
import { readAuthUrlError } from './url-error';
import type { z } from 'zod';

/** /auth/reset: request a reset link, or set a new password after opening the link. */
export function ResetPage() {
  const { recovery, loading } = useAuth();
  const [urlError] = useState(() => readAuthUrlError());
  return (
    <main className="min-h-dvh p-s4">
      <div className="w-full max-w-[420px] mx-auto grid gap-s5 py-s6">
        <BrandHeader />
        {loading ? (
          <Loading />
        ) : recovery ? (
          <NewPasswordForm />
        ) : (
          <>
            {urlError && <ErrorNotice>הקישור לאיפוס לא תקין או שפג תוקפו. אפשר לבקש קישור חדש.</ErrorNotice>}
            <RequestForm />
          </>
        )}
      </div>
    </main>
  );
}

function RequestForm() {
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const form = useForm<z.infer<typeof resetRequestSchema>>({
    resolver: zodResolver(resetRequestSchema),
    defaultValues: { email: '' },
  });
  const onSubmit = form.handleSubmit(async ({ email }) => {
    setError(null);
    const { error: err } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/reset`,
    });
    if (err && err.status !== 400 && err.status !== 404) {
      setError(authErrorMessage('reset', err));
      return;
    }
    setSent(true); // Same answer whether or not the address is registered.
  });
  return (
    <>
      <h1 className="text-title text-center">איפוס סיסמה</h1>
      {sent ? (
        <SuccessNotice>אם הכתובת רשומה אצלנו, שלחנו אליה קישור לאיפוס הסיסמה. כדאי לבדוק גם בתיקיית הספאם.</SuccessNotice>
      ) : (
        <form noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-s4">
          <p className="m-0">נשלח אליך מייל עם קישור לבחירת סיסמה חדשה.</p>
          <TextField
            label="אימייל"
            type="email"
            autoComplete="email"
            dir="ltr"
            required
            error={form.formState.errors.email?.message}
            {...form.register('email')}
          />
          {error && <ErrorNotice>{error}</ErrorNotice>}
          <Button type="submit" variant="primary" full loading={form.formState.isSubmitting}>
            שליחת קישור
          </Button>
        </form>
      )}
      <Link to="/auth" className="text-center min-h-touch grid place-items-center">
        חזרה להתחברות
      </Link>
    </>
  );
}

function NewPasswordForm() {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const form = useForm<z.infer<typeof newPasswordSchema>>({
    resolver: zodResolver(newPasswordSchema),
    defaultValues: { password: '', confirm: '' },
  });
  const onSubmit = form.handleSubmit(async ({ password }) => {
    setError(null);
    const { error: err } = await supabase.auth.updateUser({ password });
    if (err) {
      setError(authErrorMessage('updatePassword', err));
      return;
    }
    setDone(true);
  });
  const { errors, isSubmitting } = form.formState;
  if (done)
    return (
      <>
        <SuccessNotice>הסיסמה עודכנה. אפשר להמשיך.</SuccessNotice>
        <Link to="/" className={buttonClasses('primary', true)}>
          המשך לאפליקציה
        </Link>
      </>
    );
  return (
    <>
      <h1 className="text-title text-center">בחירת סיסמה חדשה</h1>
      <form noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-s4">
        <TextField label="סיסמה חדשה" type="password" autoComplete="new-password" dir="ltr" required hint="לפחות 8 תווים" error={errors.password?.message} {...form.register('password')} />
        <TextField label="אימות סיסמה" type="password" autoComplete="new-password" dir="ltr" required error={errors.confirm?.message} {...form.register('confirm')} />
        {error && <ErrorNotice>{error}</ErrorNotice>}
        <Button type="submit" variant="primary" full loading={isSubmitting}>
          שמירת סיסמה
        </Button>
      </form>
    </>
  );
}
