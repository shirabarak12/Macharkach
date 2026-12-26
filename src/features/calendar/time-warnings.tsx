import { InfoNotice } from '@/components/ui/status';
import { useToday } from '@/features/tasks/use-today';
import { calendarItems, timeWarnings, type CalendarItem } from '@shared/calendar';
import { useAvailability, useCalendar } from './api';

/** Says in words what else is at the chosen time. It never blocks saving. */
export function TimeWarnings({ item }: { item: CalendarItem | null }) {
  const { tz } = useToday();
  const from = item?.start.slice(0, 10) ?? '';
  const to = item?.end.slice(0, 10) ?? '';
  const calendar = useCalendar(from, to, item !== null && !item.allDay);
  const availability = useAvailability();
  const warnings = item && calendar.data ? timeWarnings(item, calendarItems(calendar.data, tz), availability.data ?? []) : [];
  return (
    <div role="status">{warnings.length > 0 && <InfoNotice>{warnings.join(' ')} אפשר לשמור גם כך.</InfoNotice>}</div>
  );
}
