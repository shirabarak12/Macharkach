import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

/** Prices in dollars per million tokens, from https://aistudio.google.com/docs/pricing (26.12.2026, prices from 01.01.2027). */
const PRICES: Record<string, { input: number; output: number }> = {
  'gemini-3.8-flash': { input: 1.5, output: 7.5 },
  'gemini-3.5-flash-lite': { input: 0.3, output: 2.5 },
};
/** A model that is not in the list is counted as an expensive one, so the cap still holds. */
const UNKNOWN_PRICE = { input: 10, output: 50 };

export function costUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = PRICES[model] ?? UNKNOWN_PRICE;
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
}

/** Tried in this order: the next one is used when the previous is busy or its daily quota is over. */
export function aiModels(): string[] {
  const chosen = (process.env.AI_MODELS ?? '').split(',').map((m) => m.trim()).filter(Boolean);
  return chosen.length ? chosen : Object.keys(PRICES);
}

export function monthlyBudgetUsd(): number {
  const n = Number(process.env.AI_MONTHLY_BUDGET_USD || 5);
  return Number.isFinite(n) && n >= 0 ? n : 5;
}

const keyFile = () => join(process.env.LOCAL_DIR ?? join(import.meta.dirname, '..', '..', 'local'), 'ai-key.txt');

/** The key is read for every call, so a new one works without a restart. It never leaves the server. */
export function aiKey(): string | null {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  try {
    // The key is the only line of Latin letters without spaces; the file also has a Hebrew explanation.
    const line = readFileSync(keyFile(), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim());
    return line.find((l) => /^[\w.-]{20,}$/.test(l)) ?? null;
  } catch {
    return null;
  }
}

/** An empty file with an explanation, so there is an obvious place to paste the key. An existing file is never touched. */
export function prepareKeyFile(): void {
  const file = keyFile();
  if (existsSync(file)) return;
  mkdirSync(join(file, '..'), { recursive: true });
  const lines = ['כאן מדביקים את המפתח של Gemini, בשורה נפרדת מתחת לשורה הזאת, ושומרים. הקובץ נשאר רק במחשב הזה.', '', ''];
  writeFileSync(file, `\uFEFF${lines.join('\r\n')}`, { encoding: 'utf8', flag: 'wx' });
}
