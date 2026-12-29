import { useProfile } from '@/features/profile/api';
import { BackToSettings } from './back-link';
import { Toggle } from './toggle';

/** S16 → reminder (FR11). */
export function RemindersPage() {
  const preferences = useProfile().data?.preferences;
  if (!preferences) return null; // RequireReady already loaded it.
  return (
    <div className="grid gap-s5 max-w-[640px]">
      <BackToSettings />
      <h1 className="text-title">תזכורת</h1>
      <div className="bg-panel border border-divider rounded-lg p-s4 grid gap-s2">
        <Toggle name="reminders_enabled" label="תזכורת 15 דקות לפני" saved={preferences.reminders_enabled} />
        <p className="m-0 text-sm text-secondary">
          התזכורת מופיעה פעם אחת, לפני אירוע או משימה עם שעה, וכשמחרכך פתוח על המסך. משימה בלי שעה לא מקבלת תזכורת.
        </p>
      </div>
    </div>
  );
}
