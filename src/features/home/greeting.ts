import { dayPart } from '@shared/dates';

const GREETING = { morning: 'בוקר טוב', noon: 'צהריים טובים', evening: 'ערב טוב', night: 'לילה טוב' } as const;

export function greetingText(now: Date, timeZone: string, name: string | null): string {
  const base = GREETING[dayPart(now, timeZone)];
  const clean = name?.trim();
  return clean ? `${base}, ${clean}!` : `${base}!`;
}

export function hebrewDate(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('he-IL', { timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(now);
}
