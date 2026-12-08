import { describe, expect, it } from 'vitest';
import { greetingText, hebrewDate } from './greeting';

describe('home greeting (S03)', () => {
  it('greets by name and local time', () => {
    expect(greetingText(new Date('2026-12-08T07:00:00Z'), 'Asia/Jerusalem', 'שירה')).toBe('בוקר טוב, שירה!');
    expect(greetingText(new Date('2026-12-08T18:00:00Z'), 'Asia/Jerusalem', null)).toBe('ערב טוב!');
    expect(greetingText(new Date('2026-12-08T18:00:00Z'), 'Asia/Jerusalem', '   ')).toBe('ערב טוב!');
  });
  it('formats the date in Hebrew', () => {
    expect(hebrewDate(new Date('2026-12-08T10:00:00Z'), 'Asia/Jerusalem')).toMatch(/דצמבר/);
  });
});
