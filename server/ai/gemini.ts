import { GoogleGenAI } from '@google/genai';

// The only file that knows which AI company is used. Another one needs the same function here.

export const MAX_OUTPUT_TOKENS = 8192;
const TIMEOUT_MS = 45_000;

export type AiRequest = { model: string; key: string; instructions: string; input: string; schema: object };
export type AiAnswer = { text: string; inputTokens: number; outputTokens: number };

/** "busy": another model may still answer. "key": the key was refused. "unknown": no answer, so the call may have cost money. */
export class AiError extends Error {
  constructor(readonly kind: 'busy' | 'key' | 'refused' | 'unknown') {
    super(`AI call failed: ${kind}`);
  }
}

export async function askGemini({ model, key, instructions, input, schema }: AiRequest): Promise<AiAnswer> {
  try {
    const answer = await new GoogleGenAI({ apiKey: key }).interactions.create(
      {
        model,
        input,
        system_instruction: instructions,
        response_format: { type: 'text', mime_type: 'application/json', schema },
        generation_config: { thinking_level: 'low', max_output_tokens: MAX_OUTPUT_TOKENS },
        store: false,
        automatic_continuation: false,
      },
      { timeout_ms: TIMEOUT_MS, retries: { strategy: 'none' } },
    );
    const u = answer.usage;
    return {
      text: answer.status === 'completed' ? (answer.output_text ?? '') : '',
      inputTokens: u?.total_input_tokens ?? 0,
      outputTokens: (u?.total_output_tokens ?? 0) + (u?.total_thought_tokens ?? 0),
    };
  } catch (err) {
    const { status } = err as { status?: unknown };
    if (typeof status !== 'number') throw new AiError('unknown');
    if ([404, 429, 500, 502, 503, 504, 529].includes(status)) throw new AiError('busy');
    // A wrong key is answered with 400, so its text is needed too.
    if (status === 401 || status === 403 || (status === 400 && /api.?key/i.test(String(err)))) throw new AiError('key');
    throw new AiError('refused');
  }
}
