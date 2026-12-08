import { TextField } from '@/components/ui/field';
import { SelectField } from '@/components/ui/select';
import { cn } from '@/lib/cn';
import {
  FREQUENCIES,
  WEEKDAYS,
  describeRule,
  formToRule,
  formatDay,
  monthEndNotice,
  nextOccurrences,
  type EndKind,
  type Frequency,
  type RecurrenceForm,
} from '@shared/recurrence';
import { isValidDay } from '@shared/zoned';

type Props = {
  value: RecurrenceForm;
  onChange: (next: RecurrenceForm) => void;
  /** The start day (the task's date field). */
  start: string;
  errors: Partial<Record<keyof RecurrenceForm, string>>;
  /** Shown instead of the controls when the series can no longer be changed from here. */
  lockedNote?: string | undefined;
};

const END_OPTIONS: Array<{ id: EndKind; label: string }> = [
  { id: 'none', label: 'ללא סיום' },
  { id: 'until', label: 'עד תאריך' },
  { id: 'count', label: 'אחרי מספר פעמים' },
];

/** FR02 recurrence: daily / weekly / monthly with an interval and an optional end. */
export function RecurrenceSection({ value, onChange, start, errors, lockedNote }: Props) {
  const set = (patch: Partial<RecurrenceForm>) => onChange({ ...value, ...patch });
  const freq = FREQUENCIES.find((f) => f.id === value.frequency);
  const rule = isValidDay(start) ? formToRule(value, start) : null;
  const preview = rule && value.interval >= 1 ? nextOccurrences(rule, 3) : [];
  const notice = rule ? monthEndNotice(rule) : null;

  if (lockedNote) {
    return (
      <fieldset className="grid gap-s2 border border-divider rounded-lg p-s4 m-0">
        <legend className="font-bold px-s1">חזרתיות</legend>
        <p className="m-0 text-sm text-secondary">{lockedNote}</p>
      </fieldset>
    );
  }

  return (
    <fieldset className="grid gap-s3 border border-divider rounded-lg p-s4 m-0" data-testid="recurrence">
      <legend className="font-bold px-s1">חזרתיות</legend>
      <SelectField
        label="משימה חוזרת"
        value={value.frequency ?? ''}
        onChange={(e) => {
          const f = (e.target.value || null) as Frequency | null;
          const weekdays = f === 'weekly' && value.weekdays.length === 0 && isValidDay(start) ? [new Date(`${start}T00:00:00Z`).getUTCDay()] : value.weekdays;
          set({ frequency: f, weekdays });
        }}
      >
        <option value="">לא חוזרת</option>
        {FREQUENCIES.map((f) => (
          <option key={f.id} value={f.id}>
            {f.label}
          </option>
        ))}
      </SelectField>

      {value.frequency && freq && (
        <>
          <TextField
            label={`כל כמה ${freq.unit}`}
            type="number"
            inputMode="numeric"
            min={1}
            max={99}
            value={Number.isNaN(value.interval) ? '' : value.interval}
            onChange={(e) => set({ interval: e.target.value === '' ? Number.NaN : Number(e.target.value) })}
            error={errors.interval}
          />

          {value.frequency === 'weekly' && (
            <div role="group" aria-labelledby="weekdays-label" className="grid gap-s1">
              <span id="weekdays-label" className="font-bold">
                בימים
              </span>
              <div className="flex flex-wrap gap-s1">
                {WEEKDAYS.map((d) => {
                  const on = value.weekdays.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      aria-pressed={on}
                      aria-label={d.long}
                      onClick={() => set({ weekdays: on ? value.weekdays.filter((x) => x !== d.id) : [...value.weekdays, d.id] })}
                      className={cn(
                        'size-touch rounded-full border cursor-pointer font-bold',
                        on ? 'bg-lavender text-ink border-lavender' : 'bg-panel text-text border-control-border',
                      )}
                    >
                      {d.short}
                    </button>
                  );
                })}
              </div>
              {errors.weekdays && (
                <p className="m-0 text-sm text-danger" role="alert">
                  {errors.weekdays}
                </p>
              )}
            </div>
          )}

          <div role="radiogroup" aria-labelledby="end-label" className="grid gap-s1">
            <span id="end-label" className="font-bold">
              סיום
            </span>
            {END_OPTIONS.map((o) => (
              <label key={o.id} className="flex items-center gap-s2 min-h-touch">
                <input type="radio" name="recurrence-end" checked={value.endKind === o.id} onChange={() => set({ endKind: o.id })} />
                {o.label}
              </label>
            ))}
          </div>
          {value.endKind === 'until' && (
            <TextField label="תאריך סיום" type="date" value={value.until} onChange={(e) => set({ until: e.target.value })} error={errors.until} />
          )}
          {value.endKind === 'count' && (
            <TextField
              label="מספר פעמים"
              type="number"
              inputMode="numeric"
              min={1}
              max={500}
              value={value.count ?? ''}
              onChange={(e) => set({ count: e.target.value === '' ? null : Number(e.target.value) })}
              error={errors.count}
            />
          )}

          {rule && (
            <div className="grid gap-s1 text-sm bg-bg rounded-md p-s3" aria-live="polite">
              <p className="m-0 font-bold">{describeRule(rule)}</p>
              {preview.length > 0 && <p className="m-0 text-secondary">המופעים הקרובים: {preview.map(formatDay).join(', ')}</p>}
              {notice && <p className="m-0">{notice}</p>}
              <p className="m-0 text-secondary">סימון מופע כהושלם משלים רק אותו, לא את כל הסדרה.</p>
            </div>
          )}
          {!rule && <p className="m-0 text-sm text-secondary">כדי להגדיר חזרתיות יש לבחור תאריך התחלה.</p>}
        </>
      )}
    </fieldset>
  );
}
