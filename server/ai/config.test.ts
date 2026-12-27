import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { aiKey, costUsd, monthlyBudgetUsd, prepareKeyFile } from './config';

let file = '';
beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'mk-'));
  file = join(dir, 'ai-key.txt');
  vi.stubEnv('LOCAL_DIR', dir);
  vi.stubEnv('GEMINI_API_KEY', '');
});
afterEach(() => vi.unstubAllEnvs());

const KEY = 'AIzaTest_0123456789-abcdefghij';

it('the file with only the explanation has no key; a pasted key is found, also after Notepad saved it', () => {
  expect(aiKey()).toBeNull();
  prepareKeyFile();
  expect(aiKey()).toBeNull();
  writeFileSync(file, `${readFileSync(file, 'utf8')}  ${KEY}  \r\n`);
  expect(aiKey()).toBe(KEY);
});

it('an existing key file is never overwritten', () => {
  writeFileSync(file, KEY);
  prepareKeyFile();
  expect(readFileSync(file, 'utf8')).toBe(KEY);
});

it('counts an unknown model as expensive, and a broken budget falls back to 5 dollars', () => {
  expect(costUsd('gemini-3.5-flash-lite', 1_000_000, 1_000_000)).toBeCloseTo(2.8);
  expect(costUsd('something-new', 1_000_000, 0)).toBe(10);
  vi.stubEnv('AI_MONTHLY_BUDGET_USD', 'abc');
  expect(monthlyBudgetUsd()).toBe(5);
});
