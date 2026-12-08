import { describe, expect, it } from 'vitest';
import { newPasswordSchema, onboardingSchema, signUpSchema } from './contracts';
import { authErrorMessage } from './auth-errors';

describe('sign-up contract (FR01)', () => {
  const base = { email: 'a@example.com', password: 'longenough' };

  it('cannot complete sign-up without the required consents', () => {
    expect(signUpSchema.safeParse({ ...base, acceptTerms: false, adult: true }).success).toBe(false);
    expect(signUpSchema.safeParse({ ...base, acceptTerms: true, adult: false }).success).toBe(false);
    expect(signUpSchema.safeParse({ ...base }).success).toBe(false);
    expect(signUpSchema.safeParse({ ...base, acceptTerms: true, adult: true }).success).toBe(true);
  });

  it('requires a valid email and a password of 8+ characters', () => {
    expect(signUpSchema.safeParse({ email: 'nope', password: 'longenough', acceptTerms: true, adult: true }).success).toBe(false);
    expect(signUpSchema.safeParse({ email: 'a@b.co', password: 'short', acceptTerms: true, adult: true }).success).toBe(false);
  });

  it('new password must match confirmation', () => {
    expect(newPasswordSchema.safeParse({ password: 'abcdefgh', confirm: 'abcdefgX' }).success).toBe(false);
    expect(newPasswordSchema.safeParse({ password: 'abcdefgh', confirm: 'abcdefgh' }).success).toBe(true);
  });
});

describe('onboarding contract', () => {
  it('everything except consent is optional', () => {
    expect(onboardingSchema.safeParse({ displayName: '', lifeAreas: [], challenge: null }).success).toBe(true);
  });
  it('rejects unknown life areas and challenges', () => {
    expect(onboardingSchema.safeParse({ displayName: 'x', lifeAreas: ['space'], challenge: null }).success).toBe(false);
    expect(onboardingSchema.safeParse({ displayName: 'x', lifeAreas: [], challenge: 'lazy' }).success).toBe(false);
  });
});

describe('auth error messages', () => {
  it('never reveal whether an account exists', () => {
    const wrongPassword = authErrorMessage('signIn', { status: 400, code: 'invalid_credentials' });
    const noUser = authErrorMessage('signIn', { status: 400, code: 'user_not_found' });
    expect(wrongPassword).toBe(noUser);
    expect(authErrorMessage('signUp', { code: 'user_already_exists' })).toBe(authErrorMessage('signUp', { code: 'x' }));
    expect(authErrorMessage('reset', { code: 'user_not_found' })).toBe(authErrorMessage('reset', {}));
  });
  it('explains rate limits', () => {
    expect(authErrorMessage('signIn', { status: 429 })).toMatch(/יותר מדי/);
  });
});
