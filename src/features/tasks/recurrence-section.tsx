import { TextField } from '@/components/ui/field';
import { SelectField } from '@/components/ui/select';
import { ChoiceList } from '@/components/ui/choice';
import { cn } from '@/lib/cn';
import {
  END_KINDS,
  FREQUENCIES,
  WEEKDAYS,
  describeRule,
  firstDays,
  formToRule,
  formatDay,
  recurrenceErrors,
  type Frequency,
  type RecurrenceErrors,
  type RecurrenceForm,
} from '@shared/recurrence';
import { isValidDay } from '@shared/zoned';

type Props = {
  value: RecurrenceForm;
  onChange: (next: RecurrenceForm) => void;
  /** The first day of the series ("" when no date was chosen yet). */
  start: string;
  /** The day of the month of the series. */
  monthDay: number;
  errors: RecurrenceErrors;
};

const numberOrNull = (text: string) => (text === '' ? null : Number(text));

/** FR02: every day, week or month, with an optional end, and the coming days in words. */
export function RecurrenceSection({ value, onChange, start, monthDay, errors }: Props) {
  const set = (patch: Partial<RecurrenceForm>) => onChange({ ...value, ...patch });
  const frequency = FREQUENCIES.find((f) => f.id === value.frequency);
  const complete = isValidDay(start) && !Object.keys(recurrenceErrors(value, start)).length;
  const rule = complete ? formToRule(value, start) : null;

  return (
    <fieldset className="grid gap-s3 border border-divider rounded-lg p-s4 m-0 min-w-0">
      <legend className="font-bold px-s1">חזרה</legend>
      <SelectField
        label="האם המשימה חוזרת?"
        value={value.frequency ?? ''}
        onChange={(e) => set({ frequency: (e.target.value || null) as Frequency | null })}
      >
        <option value="">לא חוזרת</option>
        {FREQUENCIES.map((f) => (
          <option key={f.id} value={f.id}>
            {f.label}
          </option>
        ))}
      </SelectField>

      {frequency && (
        <>
          <TextField
            label={`כל כמה ${frequency.many}?`}
            type="number"
            inputMode="numeric"
            min={1}
            max={99}
            value={value.interval ?? ''}
            onChange={(e) => set({ interval: numberOrNull(e.target.value) })}
            error={errors.interval}
          />
          {value.frequency === 'weekly' && (
            <div role="group" aria-labelledby="weekdays-label" className="grid gap-s2">
              <span id="weekdays-label" className="font-bold">
                באילו ימים?
              </span>
              <div className="flex flex-wrap gap-s1">
                {WEEKDAYS.map((d) => {
                  const on = value.weekdays.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      aria-pressed={on}
                      aria-label={`יום ${d.long}`}
                      onClick={() => set({ weekdays: on ? value.weekdays.filter((x) => x !== d.id) : [...value.weekdays, d.id] })}
                      className={cn(
                        'size-touch rounded-full cursor-pointer',
                        on ? 'bg-lavender text-ink border-2 border-text font-bold' : 'bg-panel text-text border border-control-border',
                      )}
                    >
                      {d.short}
                    </button>
                  );
                })}
              </div>
              {errors.weekdays && (
                <p className="m-0 text-sm text-danger" role="alert">
                  ⚠ {errors.weekdays}
                </p>
              )}
            </div>
          )}
          <ChoiceList legend="מתי זה נגמר?" name="recurrence-end" options={END_KINDS} value={value.endKind} onChange={(endKind) => set({ endKind })} />
          {value.endKind === 'until' && (
            <TextField label="תאריך סיום" type="date" min={start} value={value.until} onChange={(e) => set({ until: e.target.value })} error={errors.until} />
          )}
          {value.endKind === 'count' && (
            <TextField
              label="כמה פעמים?"
              type="number"
              inputMode="numeric"
              min={1}
              max={500}
              value={value.count ?? ''}
              onChange={(e) => set({ count: numberOrNull(e.target.value) })}
              error={errors.count}
            />
          )}
          {rule && (
            <div className="grid gap-s1 text-sm bg-bg rounded-md p-s3" aria-live="polite" data-testid="recurrence-preview">
              <p className="m-0 font-bold">{describeRule(rule, monthDay)}</p>
              <p className="m-0">הפעמים הקרובות: {firstDays(rule, 3, monthDay).map(formatDay).join(', ')}</p>
              {rule.frequency === 'monthly' && monthDay > 28 && (
                <p className="m-0">בחודש שאין בו {monthDay} ימים המשימה עוברת ליום האחרון של החודש.</p>
              )}
              <p className="m-0">סימון פעם אחת כהושלמה לא משלים את הפעמים הבאות.</p>
            </div>
          )}
        </>
      )}
    </fieldset>
  );
}
