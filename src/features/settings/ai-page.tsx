import { CheckboxField } from '@/components/ui/field';
import { useToast } from '@/components/ui/toast';
import { DumpHistory } from '@/features/brain-dump/brain-dump-page';
import { useProfile, useUpdatePreferences } from '@/features/profile/api';
import { BackToSettings } from './back-link';

/** S16 → AI: on or off, and the history of what was written. Everything else in the app works the same without it. */
export function AiSettingsPage() {
  const preferences = useProfile().data?.preferences;
  const update = useUpdatePreferences();
  const toast = useToast();
  if (!preferences) return null; // RequireReady already loaded it.
  return (
    <div className="grid gap-s5 max-w-[640px]">
      <BackToSettings />
      <h1 className="text-title">AI</h1>
      <div className="bg-panel border border-divider rounded-lg p-s4 grid gap-s2">
        <CheckboxField
          label="לקבל הצעות מה-AI"
          checked={preferences.ai_enabled}
          onChange={(e) =>
            update.mutate({ ai_enabled: e.target.checked }, { onError: () => toast.show({ text: 'לא הצלחנו לשמור את הבחירה. אפשר לנסות שוב.' }) })
          }
        />
        <p className="m-0 text-sm text-secondary">
          כשה-AI כבוי, שום טקסט לא נשלח אליו. המשימות, היומן והפתקים ממשיכים לעבוד כרגיל.
        </p>
      </div>
      <DumpHistory />
    </div>
  );
}
