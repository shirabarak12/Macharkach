import { DumpHistory } from '@/features/brain-dump/brain-dump-page';
import { useProfile } from '@/features/profile/api';
import { BackToSettings } from './back-link';
import { Toggle } from './toggle';

/** S16 → AI: on or off, and the history of what was written. Everything else in the app works the same without it. */
export function AiSettingsPage() {
  const preferences = useProfile().data?.preferences;
  if (!preferences) return null; // RequireReady already loaded it.
  return (
    <div className="grid gap-s5 max-w-[640px]">
      <BackToSettings />
      <h1 className="text-title">AI</h1>
      <div className="bg-panel border border-divider rounded-lg p-s4 grid gap-s2">
        <Toggle name="ai_enabled" label="לקבל הצעות מה-AI" saved={preferences.ai_enabled} />
        <p className="m-0 text-sm text-secondary">
          כשה-AI כבוי, שום טקסט לא נשלח אליו. המשימות, היומן והפתקים ממשיכים לעבוד כרגיל.
        </p>
        <Toggle name="proactive_enabled" label="הצעה אחת לסדר היום בכל בוקר, במסך הבית" saved={preferences.proactive_enabled} />
        <p className="m-0 text-sm text-secondary">ההצעה מופיעה רק כשה-AI פועל, ואפשר לסגור אותה בלחיצה אחת.</p>
      </div>
      <DumpHistory />
    </div>
  );
}
