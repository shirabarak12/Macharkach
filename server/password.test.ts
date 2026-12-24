// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { generatePassword, hashPassword, verifyPassword } from './password';

describe('passwords', () => {
  it('accepts only the right password and never stores it as text', async () => {
    const hash = await hashPassword('סיסמה-טובה-1');
    expect(hash).not.toContain('סיסמה');
    expect(await verifyPassword('סיסמה-טובה-1', hash)).toBe(true);
    expect(await verifyPassword('סיסמה-טובה-2', hash)).toBe(false);
  });
  it('uses a different salt every time', async () => {
    expect(await hashPassword('same')).not.toBe(await hashPassword('same'));
  });
  it('refuses a missing or damaged hash', async () => {
    expect(await verifyPassword('no such account', null)).toBe(false);
    expect(await verifyPassword('x', 'plain-text')).toBe(false);
  });
  it('generates passwords that pass the sign-up rule', () => {
    expect(generatePassword()).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  });
});
