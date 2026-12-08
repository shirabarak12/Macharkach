import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useProfile, useUpdateDisplayName } from '@/features/profile/api';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { ErrorNotice, SuccessNotice } from '@/components/ui/status';
import { displayNameSchema } from '@shared/contracts';
import { BackToSettings } from './back-link';

const schema = z.object({ displayName: displayNameSchema });

/** S16 → profile: edit display name; shows the time zone used for "today". */
export function ProfileSettingsPage() {
  const profile = useProfile();
  const update = useUpdateDisplayName();
  const [saved, setSaved] = useState(false);
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { displayName: profile.data?.profile.display_name ?? '' },
  });
  const onSubmit = form.handleSubmit(async ({ displayName }) => {
    setSaved(false);
    try {
      await update.mutateAsync(displayName);
      setSaved(true); // only after the server confirmed
    } catch {
      /* error notice below */
    }
  });
  return (
    <div className="grid gap-s5 max-w-[480px]">
      <BackToSettings />
      <h1 className="text-title">פרופיל אישי</h1>
      <form noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-s4">
        <TextField label="שם תצוגה" autoComplete="given-name" maxLength={60} error={form.formState.errors.displayName?.message} {...form.register('displayName')} />
        <p className="m-0 text-sm text-secondary">
          אזור זמן: <bdi>{profile.data?.preferences.timezone}</bdi>
        </p>
        {update.isError && <ErrorNotice>לא הצלחנו לשמור. אפשר לנסות שוב.</ErrorNotice>}
        {saved && <SuccessNotice>השם נשמר.</SuccessNotice>}
        <Button type="submit" variant="primary" loading={form.formState.isSubmitting}>
          שמירה
        </Button>
      </form>
    </div>
  );
}
