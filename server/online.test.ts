// @vitest-environment node
import { expect, it } from 'vitest';
import { onlineSettingsProblem } from './online';

it('an online system needs two long, different passwords', () => {
  expect(onlineSettingsProblem({})).toMatch(/at least 10/);
  expect(onlineSettingsProblem({ ADMIN_PASSWORD: 'long-enough-1', DEMO_PASSWORD: 'short' })).toMatch(/at least 10/);
  expect(onlineSettingsProblem({ ADMIN_PASSWORD: 'long-enough-1', DEMO_PASSWORD: 'long-enough-1' })).toMatch(/different/);
  expect(onlineSettingsProblem({ ADMIN_PASSWORD: 'long-enough-1', DEMO_PASSWORD: 'long-enough-2' })).toBeNull();
});
