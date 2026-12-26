import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CheckboxField, TextField } from '@/components/ui/field';
import { SelectField } from '@/components/ui/select';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { useAvailability, useSaveAvailability } from '@/features/calendar/api';
import { useUnsaved } from '@/features/tasks/use-unsaved';
import { AVAILABILITY_KINDS, type AvailabilityRow } from '@shared/calendar';
import { TASK_ERROR_TEXT, classifyTaskError } from '@shared/tasks';
import { BackToSettings } from './back-link';

const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
type Pause = { kind: 'break' | 'personal'; start: string; end: string };
type Day = { on: boolean; start: string; end: string; pauses: Pause[] };

const toDays = (rows: AvailabilityRow[]): Day[] =>
  DAYS.map((_, weekday) => {
    const own = rows.filter((r) => r.weekday === weekday);
    const open = own.find((r) => r.kind === 'available');
    const pauses = own.flatMap(({ kind, start, end }) => (kind === 'available' ? [] : [{ kind, start, end }]));
    return { on: Boolean(open), start: open?.start ?? '09:00', end: open?.end ?? '17:00', pauses };
  });

const toRows = (days: Day[]): AvailabilityRow[] =>
  days.flatMap((d, weekday) => (d.on ? [{ weekday, kind: 'available' as const, start: d.start, end: d.end }, ...d.pauses.map((p) => ({ weekday, ...p }))] : []));

function dayError(d: Day): string | undefined {
  if (!d.on) return undefined;
  if ([d, ...d.pauses].some((x) => !x.start || !x.end)) return 'יש לבחור שעת התחלה ושעת סיום';
  if ([d, ...d.pauses].some((x) => x.end <= x.start)) return 'שעת הסיום צריכה להיות אחרי שעת ההתחלה';
  if (d.pauses.some((p) => p.start < d.start || p.end > d.end)) return 'הפסקות וזמן אישי צריכים להיות בתוך השעות הזמינות';
  if (d.pauses.some((p, i) => d.pauses.some((q, j) => j > i && p.start < q.end && q.start < p.end))) return 'שתי הפסקות נמצאות באותן שעות';
  return undefined;
}

/** S16 → available hours for each weekday, with breaks and personal time (FR05). */
export function AvailabilityPage() {
  const saved = useAvailability();
  if (saved.isPending) return <Loading />;
  if (saved.isError)
    return (
      <div className="grid gap-s4 max-w-[640px]">
        <BackToSettings />
        <ErrorNotice onRetry={() => void saved.refetch()}>לא הצלחנו לטעון את השעות הזמינות.</ErrorNotice>
      </div>
    );
  return <Week saved={saved.data} />;
}

function Week({ saved }: { saved: AvailabilityRow[] }) {
  const save = useSaveAvailability();
  const toast = useToast();
  const navigate = useNavigate();
  const [initial] = useState(() => toDays(saved));
  const [days, setDays] = useState(initial);
  const [checked, setChecked] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const unsaved = useUnsaved(JSON.stringify(days) !== JSON.stringify(initial), () => formRef.current?.requestSubmit(), 'hours');
  const change = (weekday: number, next: Partial<Day>) => setDays(days.map((d, i) => (i === weekday ? { ...d, ...next } : d)));

  const submit = async () => {
    setChecked(true);
    if (days.some(dayError)) return;
    try {
      await save.mutateAsync(toRows(days));
      toast.show({ text: 'השעות הזמינות נשמרו.' });
      unsaved.release();
      navigate('/settings');
    } catch {
      // The notice below says so.
    }
  };

  return (
    <div className="grid gap-s5 max-w-[640px]">
      <BackToSettings />
      <header className="grid gap-s1">
        <h1 className="text-title">שעות זמינות</h1>
        <p className="m-0">מתי נוח לתכנן דברים ביומן. מה שמחוץ לשעות האלה רק יקבל הערה, ואפשר לשבץ גם שם.</p>
      </header>
      <form
        ref={formRef}
        noValidate
        className="grid gap-s4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {days.map((d, weekday) => (
          <DayHours
            key={DAYS[weekday]}
            name={DAYS[weekday] ?? ''}
            day={d}
            error={checked ? dayError(d) : undefined}
            onChange={(next) => change(weekday, next)}
            onCopy={() => {
              setDays(days.map((x) => (x.on ? { ...d, pauses: d.pauses.map((p) => ({ ...p })) } : x)));
              toast.show({ text: 'השעות הועתקו לכל הימים המסומנים. נשאר לשמור.' });
            }}
          />
        ))}
        {save.isError && <ErrorNotice>{TASK_ERROR_TEXT[classifyTaskError(save.error)]}</ErrorNotice>}
        <div>
          <Button type="submit" variant="primary" loading={save.isPending}>
            שמירה
          </Button>
        </div>
      </form>
      {unsaved.dialog}
    </div>
  );
}

type DayProps = { name: string; day: Day; error: string | undefined; onChange: (next: Partial<Day>) => void; onCopy: () => void };

function DayHours({ name, day, error, onChange, onCopy }: DayProps) {
  const changePause = (at: number, next: Partial<Pause>) => onChange({ pauses: day.pauses.map((p, i) => (i === at ? { ...p, ...next } : p)) });
  return (
    <fieldset className="grid gap-s3 bg-panel border border-divider rounded-lg px-s4 py-s2 m-0 min-w-0">
      <legend className="sr-only">יום {name}</legend>
      <CheckboxField label={<span className="font-bold text-base">יום {name}</span>} checked={day.on} onChange={(e) => onChange({ on: e.target.checked })} />
      {day.on && (
        <>
          <div className="grid grid-cols-2 gap-s3">
            <TextField label="משעה" type="time" value={day.start} onChange={(e) => onChange({ start: e.target.value })} />
            <TextField label="עד שעה" type="time" value={day.end} onChange={(e) => onChange({ end: e.target.value })} />
          </div>
          {day.pauses.map((p, i) => (
            <div key={i} role="group" aria-label={`הפסקה ${i + 1}`} className="grid grid-cols-2 sm:grid-cols-[1.2fr_1fr_1fr_auto] gap-s3 items-end border-t border-divider pt-s3">
              <div className="col-span-2 sm:col-span-1">
                <SelectField label="סוג" value={p.kind} onChange={(e) => changePause(i, { kind: e.target.value === 'personal' ? 'personal' : 'break' })}>
                  {AVAILABILITY_KINDS.filter((k) => k.id !== 'available').map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label}
                    </option>
                  ))}
                </SelectField>
              </div>
              <TextField label="משעה" type="time" value={p.start} onChange={(e) => changePause(i, { start: e.target.value })} />
              <TextField label="עד שעה" type="time" value={p.end} onChange={(e) => changePause(i, { end: e.target.value })} />
              <Button variant="ghost" aria-label={`הסרת הפסקה ${i + 1}`} onClick={() => onChange({ pauses: day.pauses.filter((_, j) => j !== i) })}>
                <Trash2 className="size-5" aria-hidden={true} />
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-s2 pb-s2">
            <Button variant="outline" onClick={() => onChange({ pauses: [...day.pauses, { kind: 'break', start: '13:00', end: '13:30' }] })}>
              <Plus className="size-5" aria-hidden={true} />
              הפסקה או זמן אישי
            </Button>
            <Button variant="ghost" onClick={onCopy}>
              העתקה לכל הימים המסומנים
            </Button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="m-0 pb-s2 text-sm text-danger">
          ⚠ {error}
        </p>
      )}
    </fieldset>
  );
}
