import { describe, expect, it } from 'vitest';
import { pickDailyIndex, pickDailyMessage } from './inspiration';
import { dayNumber, dayPart, localDay, isValidTimeZone } from './dates';

const pool = Array.from({ length: 30 }, (_, i) => ({ sort_order: i + 1, text: `m${i + 1}` }));

describe('daily inspiration (FR13)', () => {
  it('is the same for the whole local day', () => {
    const tz = 'Asia/Jerusalem';
    // 00:05 and 23:55 Israel time on 8 Dec 2026 (UTC+2)
    const early = localDay(new Date('2026-12-07T22:05:00Z'), tz);
    const late = localDay(new Date('2026-12-08T21:55:00Z'), tz);
    expect(early).toBe('2026-12-08');
    expect(late).toBe('2026-12-08');
    expect(pickDailyMessage(early, pool)).toEqual(pickDailyMessage(late, pool));
  });

  it('changes on the next local day', () => {
    for (let d = 1; d < 28; d++) {
      const today = `2026-02-${String(d).padStart(2, '0')}`;
      const tomorrow = `2026-02-${String(d + 1).padStart(2, '0')}`;
      expect(pickDailyMessage(today, pool)).not.toEqual(pickDailyMessage(tomorrow, pool));
    }
  });

  it('changes across month and year boundaries', () => {
    expect(pickDailyIndex('2026-12-31', 30)).not.toBe(pickDailyIndex('2027-01-01', 30));
  });

  it('uses the user time zone, not UTC', () => {
    const instant = new Date('2026-12-08T23:30:00Z');
    expect(localDay(instant, 'Asia/Jerusalem')).toBe('2026-12-09');
    expect(localDay(instant, 'America/New_York')).toBe('2026-12-08');
  });

  it('does not depend on the order the server returns', () => {
    const shuffled = [...pool].reverse();
    expect(pickDailyMessage('2026-12-08', shuffled)).toEqual(pickDailyMessage('2026-12-08', pool));
  });

  it('handles an empty pool', () => {
    expect(pickDailyMessage('2026-12-08', [])).toBeNull();
    expect(pickDailyIndex('2026-12-08', 0)).toBe(-1);
  });

  it('rejects malformed days', () => {
    expect(() => dayNumber('8/12/2026')).toThrow();
  });
});

describe('time zone helpers', () => {
  it('validates IANA names', () => {
    expect(isValidTimeZone('Asia/Jerusalem')).toBe(true);
    expect(isValidTimeZone('Mars/Base')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });

  it('greets by local part of day', () => {
    expect(dayPart(new Date('2026-12-08T07:00:00Z'), 'Asia/Jerusalem')).toBe('morning');
    expect(dayPart(new Date('2026-12-08T12:00:00Z'), 'Asia/Jerusalem')).toBe('noon');
    expect(dayPart(new Date('2026-12-08T17:00:00Z'), 'Asia/Jerusalem')).toBe('evening');
    expect(dayPart(new Date('2026-12-08T23:00:00Z'), 'Asia/Jerusalem')).toBe('night');
  });
});
