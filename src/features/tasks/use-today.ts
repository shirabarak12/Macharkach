import { useEffect, useState } from 'react';
import { useProfile } from '@/features/profile/api';
import { localDay } from '@shared/dates';

/** The user's local day and time zone; refreshes every minute so midnight rolls over. */
export function useToday() {
  const profile = useProfile();
  const tz = profile.data?.preferences.timezone ?? 'Asia/Jerusalem';
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return { tz, now, today: localDay(now, tz) };
}
