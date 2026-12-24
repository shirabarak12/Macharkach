import { useProfile, useUpdatePreferences } from '@/features/profile/api';
import { ChoiceList } from '@/components/ui/choice';
import { useToast } from '@/components/ui/toast';
import type { Preferences } from '@/lib/types';
import { ADDRESS_FORMS, THEMES } from '@shared/contracts';
import { BackToSettings } from './back-link';

/** S16 → display and form of address. A choice applies at once and is saved; if saving fails it goes back. */
export function DisplaySettingsPage() {
  const preferences = useProfile().data?.preferences;
  const update = useUpdatePreferences();
  const toast = useToast();
  if (!preferences) return null; // RequireReady already loaded it.

  const save = (change: Partial<Pick<Preferences, 'theme' | 'address_form'>>) =>
    update.mutate(change, { onError: () => toast.show({ text: 'לא הצלחנו לשמור את הבחירה. אפשר לנסות שוב.' }) });

  return (
    <div className="grid gap-s6 max-w-[480px]">
      <BackToSettings />
      <h1 className="text-title">תצוגה ולשון פנייה</h1>
      <ChoiceList legend="תצוגה" name="theme" options={THEMES} value={preferences.theme} onChange={(theme) => save({ theme })} />
      <ChoiceList
        legend="לשון פנייה"
        name="address-form"
        options={ADDRESS_FORMS}
        value={preferences.address_form ?? 'plural'}
        onChange={(address_form) => save({ address_form })}
      />
    </div>
  );
}
