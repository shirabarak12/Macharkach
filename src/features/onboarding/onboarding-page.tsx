import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuth } from '@/app/auth-context';
import { useAcceptTerms, useCompleteOnboarding, useProfile } from '@/features/profile/api';
import { hasValidConsent } from '@/lib/consent';
import { Button } from '@/components/ui/button';
import { CheckboxField, TextField } from '@/components/ui/field';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { AiPrivacyNote } from '@/features/auth/ai-privacy-note';
import { CHALLENGES, LIFE_AREAS, consentSchema, onboardingSchema, type OnboardingInput } from '@shared/contracts';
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
        {consentOk ? <IntroStep defaultName={p.display_name ?? ''} /> : <ConsentStep />}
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
              אני מסכים/ה ל<Link to="/legal/terms" target="_blank">תנאי השימוש</Link> ול
              <Link to="/legal/privacy" target="_blank">מדיניות הפרטיות</Link>
            </>
          }
          error={errors.acceptTerms?.message}
          {...form.register('acceptTerms')}
        />
        <CheckboxField label="אני בן/בת 18 ומעלה" error={errors.adult?.message} {...form.register('adult')} />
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

function IntroStep({ defaultName }: { defaultName: string }) {
  const complete = useCompleteOnboarding();
  const navigate = useNavigate();
  const [skipping, setSkipping] = useState(false);
  const form = useForm<OnboardingInput>({
    resolver: zodResolver(onboardingSchema),
    defaultValues: { displayName: defaultName, lifeAreas: [], challenge: null },
  });
  const { errors, isSubmitting } = form.formState;

  const finish = async (input: OnboardingInput | null) => {
    try {
      await complete.mutateAsync(input);
      navigate('/', { replace: true });
    } catch {
      // Error shown below; nothing is reported as saved.
    }
  };
  const onSubmit = form.handleSubmit((values) => finish(values));
  const skip = async () => {
    setSkipping(true);
    await finish(null);
    setSkipping(false);
  };

  return (
    <form noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-s5">
      <header className="grid gap-s1">
        <h1 className="text-title">ברוכים הבאים למחרכך!</h1>
        <p className="m-0 text-secondary">בואו נכין את המערכת בשבילכם. כל השאלות כאן לא חובה.</p>
      </header>

      <TextField label="איך לקרוא לך?" autoComplete="given-name" maxLength={60} error={errors.displayName?.message} {...form.register('displayName')} />

      <Controller
        control={form.control}
        name="lifeAreas"
        render={({ field }) => (
          <fieldset className="grid gap-s2 border-0 p-0 m-0">
            <legend className="font-bold mb-s2">מה חשוב לך לנהל?</legend>
            <div className="flex flex-wrap gap-s2">
              {LIFE_AREAS.map((area) => {
                const checked = field.value.includes(area.id);
                return (
                  <label
                    key={area.id}
                    className={
                      'inline-flex items-center gap-s2 min-h-touch px-s3 rounded-full border cursor-pointer has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus ' +
                      (checked ? 'bg-lavender border-focus font-bold' : 'bg-panel border-control-border')
                    }
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={checked}
                      onChange={() =>
                        field.onChange(checked ? field.value.filter((v) => v !== area.id) : [...field.value, area.id])
                      }
                    />
                    <span aria-hidden="true">{checked ? '✓' : '+'}</span>
                    {area.label}
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}
      />

      <Controller
        control={form.control}
        name="challenge"
        render={({ field }) => (
          <fieldset className="grid gap-s2 border-0 p-0 m-0">
            <legend className="font-bold mb-s2">האתגר המרכזי (אופציונלי)</legend>
            <div className="flex flex-wrap gap-s2">
              {CHALLENGES.map((c) => {
                const checked = field.value === c.id;
                return (
                  <label
                    key={c.id}
                    className={
                      'inline-flex items-center gap-s2 min-h-touch px-s3 rounded-full border cursor-pointer has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus ' +
                      (checked ? 'bg-butter border-control-border font-bold' : 'bg-panel border-control-border')
                    }
                  >
                    <input
                      type="radio"
                      name="challenge"
                      className="sr-only"
                      checked={checked}
                      onChange={() => field.onChange(c.id)}
                    />
                    <span aria-hidden="true">{checked ? '●' : '○'}</span>
                    {c.label}
                  </label>
                );
              })}
            </div>
            {field.value && (
              <div>
                <Button variant="ghost" onClick={() => field.onChange(null)}>
                  ניקוי הבחירה
                </Button>
              </div>
            )}
          </fieldset>
        )}
      />

      {complete.isError && <ErrorNotice>לא הצלחנו לשמור. אפשר לנסות שוב.</ErrorNotice>}

      <div className="grid gap-s2">
        <Button type="submit" variant="primary" full loading={isSubmitting && !skipping}>
          סיום והמשך
        </Button>
        <Button variant="outline" full loading={skipping} onClick={() => void skip()}>
          דילוג
        </Button>
      </div>
    </form>
  );
}
