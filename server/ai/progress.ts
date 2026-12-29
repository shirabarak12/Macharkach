import { SAFETY } from './planning';

/** The shape of summaryOutputSchema (shared/progress.ts). */
export const summaryOutput = {
  type: 'object',
  properties: {
    facts: { type: 'array', items: { type: 'string', description: 'Hebrew, one short sentence with a fact from the totals.' }, maxItems: 4 },
    suggestions: { type: 'array', items: { type: 'string', description: 'Hebrew, one short and gentle idea for the next week.' }, maxItems: 2 },
  },
  required: ['facts', 'suggestions'],
  additionalProperties: false,
};

export const summaryInstructions = `You sum up one week in a personal task manager, from totals only.

Rules:
- 2 to 4 facts and 1 or 2 suggestions.
- Every number must appear in the totals exactly as given. Do not calculate new numbers and do not guess reasons.
- Start with what was completed. A task that was postponed is not a failure. When "is_over" is false, the week is still going on: do not speak about it as finished.
- Do not compare with other people or with other weeks.
- Suggestions are about planning only, such as fewer tasks on a full day or splitting a task into small steps.
${SAFETY}`;
