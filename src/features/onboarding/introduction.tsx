import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useCompleteOnboarding } from '@/features/profile/api';
import { useTaskMutations } from '@/features/tasks/api';
import { useToday } from '@/features/tasks/use-today';
import { Button } from '@/components/ui/button';
import { ChoiceList } from '@/components/ui/choice';
import { TextField } from '@/components/ui/field';
import { ErrorNotice } from '@/components/ui/status';
import { cn } from '@/lib/cn';
import { addressed, type AddressText } from '@shared/address';
import { ADDRESS_FORMS, CHALLENGES, LIFE_AREAS, onboardingSchema, type OnboardingInput } from '@shared/contracts';
import { emptyTaskForm, formToFields } from '@shared/tasks';

type Step = { title: AddressText; field?: keyof OnboardingInput; body: ReactNode };

/** S02: one short question on each screen. All of it can be skipped; answers already given are kept. */
export function Introduction({ defaultName }: { defaultName: string }) {
  const complete = useCompleteOnboarding();
  const { save } = useTaskMutations();
  const { tz, today } = useToday();
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  const [skipping, setSkipping] = useState(false);
  const taskSaved = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useForm<OnboardingInput>({
    resolver: zodResolver(onboardingSchema),
    defaultValues: { displayName: defaultName, addressForm: null, lifeAreas: [], challenge: null, firstTask: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const addressForm = useWatch({ control: form.control, name: 'addressForm' });
  const say = (text: AddressText) => addressed(addressForm, text);

  // A new screen starts at its heading, also for a screen reader.
  useEffect(() => {
    if (index > 0) heading.current?.focus();
  }, [index]);

  const finish = async ({ firstTask, ...answers }: OnboardingInput) => {
    try {
      // The task first: if one of the two fails, trying again does not add the task twice.
      if (firstTask.trim() && !taskSaved.current) {
        await save.mutateAsync({
          id: null,
          fields: formToFields({ ...emptyTaskForm, title: firstTask, scheduledDate: today }, tz),
          expectedVersion: null,
        });
        taskSaved.current = true;
      }
      await complete.mutateAsync(answers);
      navigate('/', { replace: true });
    } catch {
      // Error shown below; nothing is reported as saved.
    }
  };

  const steps: Step[] = [
    {
      title: { one: 'איך לקרוא לך?', plural: 'איך לקרוא לכם?' },
      field: 'displayName',
      body: <TextField label="שם או כינוי" autoComplete="given-name" maxLength={60} error={errors.displayName?.message} {...form.register('displayName')} />,
    },
    {
      title: { one: 'איך לפנות אליך?', plural: 'איך לפנות אליכם?' },
      body: (
        <>
          <Controller
            control={form.control}
            name="addressForm"
            render={({ field }) => (
              <ChoiceList legend="לשון פנייה" name="address-form" options={ADDRESS_FORMS} value={field.value} onChange={field.onChange} />
            )}
          />
          <p className="m-0 text-sm text-secondary">בלי בחירה, הפנייה תהיה בלשון רבים. אפשר לשנות בהגדרות.</p>
        </>
      ),
    },
    {
      title: { one: 'מה חשוב לך לנהל?', plural: 'מה חשוב לכם לנהל?' },
      body: (
        <Controller
          control={form.control}
          name="lifeAreas"
          render={({ field }) => (
            <fieldset className="border-0 p-0 m-0 flex flex-wrap gap-s2">
              <legend className="mb-s2">אפשר לבחור כמה תחומים</legend>
              {LIFE_AREAS.map((area) => {
                const checked = field.value.includes(area.id);
                return (
                  <label
                    key={area.id}
                    className={cn(
                      'inline-flex items-center gap-s2 min-h-touch px-s3 rounded-full border cursor-pointer has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus has-[:focus-visible]:outline-offset-2',
                      checked ? 'bg-lavender text-ink border-text font-bold' : 'bg-panel border-control-border',
                    )}
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={checked}
                      onChange={() => field.onChange(checked ? field.value.filter((v) => v !== area.id) : [...field.value, area.id])}
                    />
                    <span aria-hidden="true">{checked ? '✓' : '+'}</span>
                    {area.label}
                  </label>
                );
              })}
            </fieldset>
          )}
        />
      ),
    },
    {
      title: { one: 'מה הכי מאתגר אותך?', plural: 'מה הכי מאתגר אתכם?' },
      body: (
        <Controller
          control={form.control}
          name="challenge"
          render={({ field }) => (
            <ChoiceList legend="האתגר המרכזי" name="challenge" options={CHALLENGES} value={field.value} onChange={field.onChange} />
          )}
        />
      ),
    },
    {
      title: { one: 'ככה זה עובד', plural: 'ככה זה עובד' },
      body: (
        <ol className="m-0 ps-s5 grid gap-s3">
          <li>
            <strong>בבית</strong> רואים את המשימות של היום, ומוסיפים משימה חדשה בשורה אחת.
          </li>
          <li>
            <strong>במשימות</strong> נמצאות כל המשימות, עם חיפוש וסינון. למשימה מספיק שם. כל השאר לא חובה.
          </li>
          <li>
            <strong>סימון בתיבה</strong> משלים משימה. משימה שנמחקה מחכה 30 יום בסל המחזור.
          </li>
          <li>
            <strong>בהגדרות</strong> משנים קטגוריות, צבעים, מצב כהה ולשון פנייה.
          </li>
        </ol>
      ),
    },
    {
      title: { female: 'רוצה להוסיף משימה ראשונה?', male: 'רוצה להוסיף משימה ראשונה?', plural: 'רוצים להוסיף משימה ראשונה?' },
      field: 'firstTask',
      body: (
        <TextField
          label="שם המשימה (לא חובה)"
          maxLength={200}
          hint="משהו קטן להיום. למשל: לשתות כוס מים."
          error={errors.firstTask?.message}
          {...form.register('firstTask')}
        />
      ),
    },
  ];
  const step = steps[index] as Step;
  const last = index === steps.length - 1;

  const next = async () => {
    if (step.field && !(await form.trigger(step.field))) return;
    if (last) await form.handleSubmit(finish)();
    else setIndex(index + 1);
  };
  const skip = async () => {
    setSkipping(true);
    const v = form.getValues();
    await finish({ ...v, displayName: v.displayName.trim().slice(0, 60), firstTask: '' });
    setSkipping(false);
  };

  return (
    <form
      noValidate
      className="grid gap-s5"
      onSubmit={(e) => {
        e.preventDefault();
        void next();
      }}
    >
      <header className="grid gap-s1">
        {index === 0 && <p className="m-0 text-sub font-bold">ברוכים הבאים למחרכך!</p>}
        <p className="m-0 text-sm text-secondary">
          שלב {index + 1} מתוך {steps.length}. הכול כאן לא חובה.
        </p>
        <h1 ref={heading} tabIndex={-1} className="text-title outline-none">
          {say(step.title)}
        </h1>
      </header>

      <div key={index} className="grid gap-s3">
        {step.body}
      </div>

      {(complete.isError || save.isError) && <ErrorNotice>לא הצלחנו לשמור. אפשר לנסות שוב.</ErrorNotice>}

      <div className="grid gap-s2">
        <Button type="submit" variant="primary" full loading={isSubmitting && !skipping}>
          {last ? 'סיום' : 'המשך'}
        </Button>
        <div className="flex gap-s2">
          {index > 0 && (
            <Button variant="outline" className="flex-1" onClick={() => setIndex(index - 1)}>
              חזרה
            </Button>
          )}
          <Button variant="ghost" className="flex-1" loading={skipping} onClick={() => void skip()}>
            דילוג
          </Button>
        </div>
      </div>
    </form>
  );
}
