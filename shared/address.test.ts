import { describe, expect, it } from 'vitest';
import { addressed } from './address';

describe('form of address (FR01)', () => {
  const text = { female: 'בחרי', male: 'בחר', plural: 'בחרו' };
  it('uses the chosen form', () => {
    expect(addressed('female', text)).toBe('בחרי');
    expect(addressed('male', text)).toBe('בחר');
    expect(addressed('female', { one: 'שלך', plural: 'שלכם' })).toBe('שלך');
  });
  it('falls back to the plural when nothing was chosen', () => {
    expect(addressed(null, text)).toBe('בחרו');
    expect(addressed(undefined, { one: 'שלך', plural: 'שלכם' })).toBe('שלכם');
  });
});
