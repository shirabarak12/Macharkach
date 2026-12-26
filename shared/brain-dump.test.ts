import { describe, expect, it } from 'vitest';
import { checkSuggestions, noteToForm, sameTask, savedText, suggestionToForm, type AiOutput, type Suggestion } from './brain-dump';

const ctx = {
  source: 'מחר ב-10 רופא שיניים, לקנות את החלב ואני עייפה',
  today: '2026-12-26',
  categories: [{ id: 'c1', name: 'בריאות וכושר' }],
  openTasks: [{ id: 't1', title: 'לקנות חלב' }],
};
type Raw = AiOutput['items'][number];
const item = (x: Partial<Raw>): Raw => ({ kind: 'task', title: 'ללכת לרופא שיניים', quote: 'מחר ב-10 רופא שיניים', ...x });
const check = (...items: Raw[]) => checkSuggestions({ items, questions: [] }, ctx).items;

describe('checkSuggestions', () => {
  it('keeps the details that are valid', () => {
    const [s] = check(item({ category: 'בריאות וכושר', day: '2026-12-27', time: '10:00', urgency: 3 }));
    expect(s).toMatchObject({ categoryId: 'c1', day: '2026-12-27', time: '10:00', urgency: 3, duplicate: null });
    expect(suggestionToForm(s as Suggestion)).toMatchObject({ scheduledDate: '2026-12-27', scheduledTime: '10:00', status: 'not_started' });
  });
  it('drops a past or impossible date, an unknown category and a wrong urgency, but keeps the task', () => {
    expect(check(item({ day: '2026-12-25', time: '10:00', due_day: '2026-02-30', category: 'אין כזאת', urgency: 9 }))).toMatchObject([
      { day: null, time: null, dueDay: null, categoryId: null, urgency: null },
    ]);
  });
  it('drops an item that is not from the text', () => {
    expect(check(item({ title: 'לשלם חשבון חשמל', quote: 'לשלם חשבון חשמל' }), item({ quote: '' }))).toEqual([]);
  });
  it('merges the same task and points at an open task that looks the same', () => {
    const milk = { quote: 'לקנות את החלב' };
    expect(check(item({ ...milk, title: 'לקנות את החלב' }), item({ ...milk, title: 'לקנות חלב' }))).toMatchObject([{ duplicate: { id: 't1' } }]);
  });
  it('a note has no dates and no category', () => {
    expect(check(item({ kind: 'note', title: 'אני עייפה', quote: 'אני עייפה', day: '2026-12-27', category: 'בריאות וכושר' }))).toMatchObject([
      { kind: 'note', day: null, categoryId: null },
    ]);
  });
  it('keeps at most three questions', () => {
    expect(checkSuggestions({ items: [], questions: ['א', ' ', 'ב', 'ג', 'ד'] }, ctx).questions).toEqual(['א', 'ב', 'ג']);
  });
});

it('sameTask ignores small words, punctuation and vowel points, not different actions', () => {
  expect(sameTask('לקנות חָלָב!', 'לקנות את החלב')).toBe(true);
  expect(sameTask('לקנות חלב', 'לקנות לחם')).toBe(false);
  expect(sameTask('', '')).toBe(false);
});

it('noteToForm: the first line is the name, the rest stays in the description', () => {
  expect(noteToForm(' ללמוד גיטרה ')).toMatchObject({ title: 'ללמוד גיטרה', description: '' });
  expect(noteToForm('ללמוד גיטרה\nלבדוק מחירים')).toMatchObject({ title: 'ללמוד גיטרה', description: 'ללמוד גיטרה\nלבדוק מחירים' });
});

it('savedText', () => {
  expect(savedText(2, 1)).toBe('נשמרו 2 משימות ופתק אחד.');
  expect(savedText(1, 2)).toBe('נשמרו משימה אחת ו-2 פתקים.');
  expect(savedText(1, 0)).toBe('נשמרה משימה אחת.');
  expect(savedText(0, 1)).toBe('נשמר פתק אחד.');
  expect(savedText(0, 3)).toBe('נשמרו 3 פתקים.');
});
