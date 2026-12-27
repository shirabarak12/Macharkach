/** FR12: five faces and a load of 1 to 5. Always optional, and seen only by the user. */
export const MOODS = [
  { id: 5, face: '😄', label: 'מעולה', tone: 'bg-lavender' },
  { id: 4, face: '🙂', label: 'טוב', tone: 'bg-butter' },
  { id: 3, face: '😐', label: 'בסדר', tone: 'bg-pistachio' },
  { id: 2, face: '😕', label: 'קצת קשה', tone: 'bg-blue' },
  { id: 1, face: '😣', label: 'קשה', tone: 'bg-pink' },
] as const;
export const LOADS = [1, 2, 3, 4, 5] as const;

export type MoodCheck = { id: string; mood: number | null; load: number | null; local_day: string; created_at: string };

export function moodText(c: Pick<MoodCheck, 'mood' | 'load'>): string {
  const mood = MOODS.find((m) => m.id === c.mood);
  return [mood && `${mood.face} ${mood.label}`, c.load && `עומס ${c.load} מתוך 5`].filter(Boolean).join(' · ');
}
