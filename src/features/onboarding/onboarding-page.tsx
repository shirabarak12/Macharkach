import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuth } from '@/app/auth-context';
import { useAcceptTerms, useProfile } from '@/features/profile/api';
import { hasValidConsent } from '@/lib/consent';
import { Button } from '@/components/ui/button';
import { CheckboxField } from '@/components/ui/field';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { AiPrivacyNote } from '@/features/auth/ai-privacy-note';
import { consentSchema } from '@shared/contracts';
import { Introduction } from './introduction';
import type { z } from 'zod';

/** S02: consent (required, cannot be skipped) then a short, skippable introduction. */
export function OnboardingPage() {
  const profile = useProfile();
  if (profile.isPending) return <Loading label="טוען…" />;
  if (profile.isError)
    return (
      <main className="p-s6 max-w-[480px] mx-auto">
        <ErrorNotice onRetry={() => void profile.refetch()}>לא הצלחנו לטעון את הפרופיל. אפשר לנסות שוב.</ErrorNotice>
      </main>
    );
  const { profile: p } = profile.data;
  const consentOk = hasValidConsent(p);
  if (consentOk && p.onboarding_done) return <Navigate to="/" replace />;
  return (
    <main className="min-h-dvh p-s4">
      <div className="w-full max-w-[480px] mx-auto grid gap-s5 py-s6">
        {consentOk ? <Introduction defaultName={p.display_name ?? ''} /> : <ConsentStep />}
      </div>
    </main>
  );
}

function ConsentStep() {
  const accept = useAcceptTerms();
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const form = useForm<z.infer<typeof consentSchema>>({
    resolver: zodResolver(consentSchema),
    defaultValues: { acceptTerms: false as unknown as true, adult: false as unknown as true },
  });
  const { errors } = form.formState;
  const onSubmit = form.handleSubmit(async () => {
    await accept.mutateAsync().catch(() => undefined);
  });
  return (
    <form noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-s4">
      <h1 className="text-title">רגע לפני שמתחילים</h1>
      <p className="m-0">כדי להשתמש במחרכך צריך לאשר את התנאים. את השלב הזה אי אפשר לדלג.</p>
      <fieldset className="grid gap-s1 border-0 p-0 m-0">
        <legend className="sr-only">הסכמות נדרשות</legend>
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
      <AiPrivacyNote />
      {accept.isError && <ErrorNotice>לא הצלחנו לשמור את האישור. אפשר לנסות שוב.</ErrorNotice>}
      <Button type="submit" variant="primary" full loading={accept.isPending}>
        אישור והמשך
      </Button>
      <Button
        variant="ghost"
        full
        onClick={() => void signOut().then(() => navigate('/auth', { replace: true }))}
      >
        יציאה מהחשבון
      </Button>
    </form>
  );
}
