import type { Db } from '../db';
import { HttpError } from '../errors';
import { FailureLimiter } from '../rate-limit';
import { aiKey, aiModels, costUsd, monthlyBudgetUsd } from './config';
import { AiError, askGemini, MAX_OUTPUT_TOKENS } from './gemini';

const calls = new FailureLimiter(15, 10 * 60_000); // counts every call, not only failures

type Question = { instructions: string; input: string; schema: object };

/** Asks the AI under the monthly cap (architecture §10). Only the cost is stored, never the text. */
export async function askAi(pool: Db, userId: string, q: Question): Promise<unknown> {
  const key = aiKey();
  if (!key) throw new HttpError(409, 'ai_not_connected');
  if (calls.blocked(userId)) throw new HttpError(429, 'ai_busy');
  calls.fail(userId);
  // A Hebrew letter is less than one token, so this is more than the call can really cost.
  const inputLimit = q.instructions.length + q.input.length + JSON.stringify(q.schema).length;
  let outOfBudget = false;
  for (const model of aiModels()) {
    const { rows } = await pool.query<{ id: string | null }>('select private.ai_reserve($1, $2, $3, $4) as id', [
      userId, model, costUsd(model, inputLimit, MAX_OUTPUT_TOKENS), monthlyBudgetUsd(),
    ]);
    const id = rows[0]?.id;
    if (!id) {
      outOfBudget = true; // a cheaper model may still fit
      continue;
    }
    try {
      const a = await askGemini({ model, key, ...q });
      await pool.query(`update private.ai_usage set state = 'done', input_tokens = $2, output_tokens = $3, cost_usd = $4 where id = $1`, [
        id, a.inputTokens, a.outputTokens, costUsd(model, a.inputTokens, a.outputTokens),
      ]);
      return JSON.parse(a.text) as unknown;
    } catch (err) {
      if (!(err instanceof AiError)) {
        if (err instanceof SyntaxError) throw new HttpError(502, 'ai_failed');
        throw err;
      }
      console.error(`AI (${model}): ${err.kind}`);
      // Without an answer the call may still be charged, so its highest cost stays in the sum.
      await pool.query(`update private.ai_usage set state = 'failed', cost_usd = case when $2 then cost_usd else 0 end where id = $1`, [id, err.kind === 'unknown']);
      if (err.kind === 'key') throw new HttpError(409, 'ai_not_connected');
      if (err.kind !== 'busy') throw new HttpError(502, 'ai_failed');
    }
  }
  throw outOfBudget ? new HttpError(429, 'ai_budget') : new HttpError(429, 'ai_busy');
}
