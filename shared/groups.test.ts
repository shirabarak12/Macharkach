import { describe, expect, it } from 'vitest';
import { groupNameSchema, inviteLink, membersText, momentText, nextInLine, openTasksText, sharedFormSchema, updateText } from './groups';

describe('groups', () => {
  it('writes an update without guessing anyone’s gender, also when the name is missing', () => {
    expect(updateText({ kind: 'assigned', title: 'חלב', actor: 'דנה' })).toBe('דנה: אפשר לקחת את ״חלב״?');
    expect(updateText({ kind: 'completed', title: 'חלב', actor: null })).toBe('״חלב״ הושלמה על ידי מישהו מהקבוצה');
    expect(updateText({ kind: 'left', title: 'הבית', actor: 'נועם' })).toBe('נועם כבר לא בקבוצה ״הבית״');
    expect(updateText({ kind: 'joined', title: 'הבית', actor: 'נועם' })).toBe('הצטרפות חדשה לקבוצה ״הבית״: נועם');
    const left = { kind: 'left', title: 'הבית', actor: 'נועם' } as const;
    expect(updateText({ ...left, moved: { count: 2, toMe: true, name: 'דנה' } })).toBe('נועם כבר לא בקבוצה ״הבית״. 2 משימות פתוחות עברו אליך');
    expect(updateText({ ...left, moved: { count: 1, toMe: false, name: 'דנה' } })).toContain('משימה פתוחה אחת עברה אל דנה');
    expect(updateText({ kind: 'declined', title: 'חלב', actor: 'נועם' })).toContain('בלי אחראי');
  });
  it('keeps the secret of a link after the #', () => {
    expect(new URL(inviteLink('http://localhost:3000', 'abc')).pathname).toBe('/join');
    expect(new URL(inviteLink('http://localhost:3000', 'abc')).hash).toBe('#abc');
  });
  it('counts in words', () => {
    expect([membersText(1), membersText(3), openTasksText(0), openTasksText(1), openTasksText(4)]).toEqual([
      'חבר אחד בקבוצה', '3 חברים בקבוצה', 'אין משימות פתוחות', 'משימה פתוחה אחת', '4 משימות פתוחות',
    ]);
  });
  it('trims names and refuses empty or long ones', () => {
    expect(groupNameSchema.parse(' בית ')).toBe('בית');
    expect(groupNameSchema.safeParse('  ').success).toBe(false);
    expect(groupNameSchema.safeParse('א'.repeat(61)).success).toBe(false);
    const form = { listId: '7f1c0a52-3d0e-4b61-9d55-1c4a8f2b7e10', title: 'חלב', description: '', dueDate: '' };
    expect(sharedFormSchema.safeParse(form).success).toBe(true);
    expect(sharedFormSchema.safeParse({ ...form, dueDate: '2027-02-30' }).success).toBe(false);
  });
  it('shows a moment in the user’s own time zone', () => {
    expect(momentText('2026-12-28T22:30:00Z', 'Asia/Jerusalem', '2026-12-29')).toBe('היום 00:30');
  });
});

it('the next in line is by the order of joining, and after the last comes the first', () => {
  const people = ['a', 'b', 'c'].map((id) => ({ id, name: id }));
  expect([nextInLine(people, 'a')?.id, nextInLine(people, 'c')?.id]).toEqual(['b', 'a']);
  expect(nextInLine([{ id: 'a', name: 'a' }], 'a')).toBeNull();
});
