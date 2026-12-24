// @vitest-environment node
import { expect, it } from 'vitest';
import { FailureLimiter } from './rate-limit';

it('blocks after too many failures, per key, until the window ends', () => {
  const l = new FailureLimiter(3, 1000);
  for (let i = 0; i < 3; i++) {
    expect(l.blocked('a', 0)).toBe(false);
    l.fail('a', 0);
  }
  expect(l.blocked('a', 10)).toBe(true);
  expect(l.blocked('b', 10)).toBe(false);
  expect(l.blocked('a', 1001)).toBe(false);
  l.fail('a', 1001);
  expect(l.blocked('a', 1002)).toBe(false);
});
