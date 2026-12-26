// The text is kept in this browser until it gets suggestions or is saved as a note, so nothing that goes wrong loses it.
// The key starts with "macharkach." and is therefore cleared at sign-out (lib/consent.ts).
const key = (userId: string) => `macharkach.brain-dump.${userId}`;

export const readDraft = (userId: string) => localStorage.getItem(key(userId)) ?? '';

export function writeDraft(userId: string, text: string): void {
  if (text) localStorage.setItem(key(userId), text);
  else localStorage.removeItem(key(userId));
}
