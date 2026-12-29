import { useState } from 'react';
import { CheckboxField } from '@/components/ui/field';
import { useToast } from '@/components/ui/toast';
import { useUpdatePreferences } from '@/features/profile/api';

type Name = 'ai_enabled' | 'proactive_enabled' | 'reminders_enabled';

/** One setting that is on or off, saved with the click. */
export function Toggle({ name, label, saved }: { name: Name; label: string; saved: boolean }) {
  const update = useUpdatePreferences();
  const toast = useToast();
  // The box follows the click at once, without waiting for the save.
  const [on, setOn] = useState(saved);
  return (
    <CheckboxField
      label={label}
      checked={on}
      onChange={(e) => {
        const next = e.target.checked;
        setOn(next);
        update.mutate(
          { [name]: next },
          {
            onError: () => {
              setOn(!next);
              toast.show({ text: 'לא הצלחנו לשמור את הבחירה. אפשר לנסות שוב.' });
            },
          },
        );
      }}
    />
  );
}
