import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronRight } from 'lucide-react';
import { Button, buttonClasses } from '@/components/ui/button';
import { CheckboxField, TextField } from '@/components/ui/field';
import { SelectField } from '@/components/ui/select';
import { ConfirmDialog } from '@/components/ui/dialog';
import { ErrorNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { useCategories } from '@/features/categories/api';
import { useToday } from '@/features/tasks/use-today';
import { useUnsaved } from '@/features/tasks/use-unsaved';
import {
  addMinutes,
  eventFormSchema,
  eventFormToFields,
  eventToForm,
  minutesBetween,
  newEventForm,
  nextHour,
  type CalendarItem,
  type EventForm,
  type EventRow,
} from '@shared/calendar';
import { PAST_DATE_TEXT, TASK_ERROR_TEXT, classifyTaskError, type TaskErrorKind } from '@shared/tasks';
import { addDays, isValidDay, isValidTime, utcToZoned } from '@shared/zoned';
import { useEvent, useEventMutations } from './api';
import { useBack } from './links';
import { TimeWarnings } from './time-warnings';

const ERROR_TEXT: Record<TaskErrorKind, string> = {
  ...TASK_ERROR_TEXT,
  conflict: 'האירוע השתנה בחלון או במכשיר אחר. כדי לא לדרוס את השינוי, אפשר לטעון את הגרסה העדכנית.',
  not_found: 'האירוע לא נמצא. ייתכן שנמחק.',
};

function BackToCalendar() {
  const back = useEventBack();
  return (
    <Link to={back.to} className="inline-flex items-center gap-s1 min-h-touch no-underline text-text font-bold w-fit">
      <ChevronRight className="size-5" aria-hidden={true} />
      {back.label}
    </Link>
  );
}

/** An event belongs to the calendar, so without a known origin that is where it returns. */
function useEventBack() {
  const back = useBack();
  return back.to === '/tasks' ? { to: '/calendar', label: 'חזרה ליומן' } : back;
}

/** /calendar/new and /calendar/events/:id */
export function EventEditorPage() {
  const { id } = useParams();
  const event = useEvent(id);
  if (!id) return <EventEditor event={null} />;
  if (event.isPending) return <Loading label="טוען אירוע…" />;
  if (!event.data)
    return (
      <div className="grid gap-s4 max-w-[640px]">
        <BackToCalendar />
        {event.isError ? <ErrorNotice onRetry={() => void event.refetch()}>לא הצלחנו לטעון את האירוע.</ErrorNotice> : <ErrorNotice>{ERROR_TEXT.not_found}</ErrorNotice>}
      </div>
    );
  return <EventEditor key={event.data.id} event={event.data} />;
}

/** The event as it would appear in the calendar; null while the hours are not complete. */
function draftItem(f: Pick<EventForm, 'allDay' | 'startDate' | 'startTime' | 'endDate' | 'endTime' | 'happened'>, key: string): CalendarItem | null {
  if (f.allDay || ![f.startDate, f.endDate].every(isValidDay) || ![f.startTime, f.endTime].every(isValidTime)) return null;
  const start = `${f.startDate}T${f.startTime}`;
  const end = `${f.endDate}T${f.endTime}`;
  // Two weeks are enough to look through; a longer event overlaps nearly everything.
  if (end <= start || addDays(f.startDate, 14) < f.endDate) return null;
  return { key, kind: 'event', title: '', categoryId: null, done: f.happened, allDay: false, start, end };
}

function EventEditor({ event }: { event: EventRow | null }) {
  const { tz, today } = useToday();
  const [params] = useSearchParams();
  const categories = useCategories();
  const m = useEventMutations();
  const toast = useToast();
  const navigate = useNavigate();
  const back = useEventBack().to;
  const latest = useEvent(event?.id);
  // What this screen started from. A later change elsewhere is a conflict, not a silent refresh.
  const [base, setBase] = useState(event);
  const [errorKind, setErrorKind] = useState<TaskErrorKind | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [asking, setAsking] = useState(false);

  const [initial] = useState<EventForm>(() => {
    if (event) return eventToForm(event, tz);
    const day = params.get('day') ?? '';
    const time = params.get('time') ?? '';
    const chosen = isValidDay(day) && day >= today ? day : today;
    if (chosen === today && !isValidTime(time) && !params.has('allDay')) {
      const clock = utcToZoned(new Date().toISOString(), tz);
      const soon = nextHour(`${clock.day}T${clock.time}`);
      return newEventForm(soon.slice(0, 10), soon.slice(11));
    }
    return { ...newEventForm(chosen, isValidTime(time) ? time : null), allDay: params.has('allDay') };
  });
  const form = useForm<EventForm>({ resolver: zodResolver(eventFormSchema), defaultValues: initial });
  const { errors, isSubmitting, isDirty } = form.formState;
  const [allDay, startDate, startTime, endDate, endTime, happened] = useWatch({ control: form.control, name: ['allDay', 'startDate', 'startTime', 'endDate', 'endTime', 'happened'] });

  useEffect(() => {
    form.setFocus('title');
  }, [form]);

  const unsaved = useUnsaved(isDirty, () => formRef.current?.requestSubmit(), 'event');

  /** The end follows the start, so the event keeps its length. */
  const changeStart = (next: { startDate?: string; startTime?: string }) => {
    const v = form.getValues();
    const options = { shouldDirty: true, shouldValidate: form.formState.isSubmitted };
    const start = { date: next.startDate ?? v.startDate, time: next.startTime ?? v.startTime };
    if ([v.startDate, v.endDate, start.date].every(isValidDay) && [v.startTime, v.endTime, start.time].every(isValidTime)) {
      const end = addMinutes(`${start.date}T${start.time}`, Math.max(minutesBetween(`${v.startDate}T${v.startTime}`, `${v.endDate}T${v.endTime}`), 15));
      form.setValue('endDate', end.slice(0, 10), options);
      form.setValue('endTime', end.slice(11), options);
    }
    form.setValue('startDate', start.date, options);
    form.setValue('startTime', start.time, options);
  };

  const save = async (values: EventForm, from: EventRow | null) => {
    setErrorKind(null);
    try {
      await m.save.mutateAsync({ id: from?.id ?? null, fields: eventFormToFields(values, tz), expectedVersion: from?.version ?? null });
      toast.show({ text: from ? 'האירוע נשמר.' : 'האירוע נוסף ליומן.' });
      unsaved.release();
      navigate(back);
    } catch (e) {
      setErrorKind(classifyTaskError(e));
    }
  };
  const submit = (from: EventRow | null) =>
    form.handleSubmit((values) => {
      if (values.startDate < today && values.startDate !== form.formState.defaultValues?.startDate)
        return form.setError('startDate', { message: PAST_DATE_TEXT }, { shouldFocus: true });
      return save(values, from);
    })();

  const loadLatest = async () => {
    const { data } = await latest.refetch();
    if (!data) return setErrorKind('not_found');
    setBase(data);
    form.reset(eventToForm(data, tz));
    setErrorKind(null);
  };
  const keepMine = async () => {
    const { data } = await latest.refetch();
    if (!data) return setErrorKind('not_found');
    setBase(data);
    await submit(data);
  };

  const remove = async () => {
    if (!base) return;
    setAsking(false);
    try {
      await m.remove.mutateAsync(base);
      toast.show({ text: 'האירוע נמחק.' });
      unsaved.release();
      navigate(back);
    } catch (e) {
      setErrorKind(classifyTaskError(e));
    }
  };

  return (
    <div className="grid gap-s5 max-w-[640px]">
      <BackToCalendar />
      <h1 className="text-title">{event ? 'פרטי אירוע' : 'אירוע חדש'}</h1>
      <form
        ref={formRef}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit(base);
        }}
        className="grid gap-s4"
      >
        <TextField label="שם האירוע" required maxLength={200} error={errors.title?.message} {...form.register('title')} />
        {event && <CheckboxField label="האירוע קרה" {...form.register('happened')} />}
        <CheckboxField label="כל היום" {...form.register('allDay')} />
        <fieldset className="border-0 p-0 m-0 min-w-0">
          <legend className="font-bold mb-s2">התחלה</legend>
          <div className="grid grid-cols-2 gap-s3">
            <TextField
              label="תאריך התחלה"
              type="date"
              min={today}
              error={errors.startDate?.message}
              {...form.register('startDate')}
              onChange={(e) => changeStart({ startDate: e.target.value })}
            />
            {!allDay && (
              <TextField
                label="שעת התחלה"
                type="time"
                error={errors.startTime?.message}
                {...form.register('startTime')}
                onChange={(e) => changeStart({ startTime: e.target.value })}
              />
            )}
          </div>
        </fieldset>
        <fieldset className="border-0 p-0 m-0 min-w-0">
          <legend className="font-bold mb-s2">סיום</legend>
          <div className="grid grid-cols-2 gap-s3">
            <TextField label="תאריך סיום" type="date" min={startDate} error={errors.endDate?.message} {...form.register('endDate')} />
            {!allDay && <TextField label="שעת סיום" type="time" error={errors.endTime?.message} {...form.register('endTime')} />}
          </div>
        </fieldset>
        <TimeWarnings item={draftItem({ allDay, startDate, startTime, endDate, endTime, happened }, `event:${event?.id ?? ''}`)} />

        <Controller
          control={form.control}
          name="categoryId"
          render={({ field }) => (
            <SelectField label="קטגוריה" value={field.value ?? ''} onChange={(e) => field.onChange(e.target.value || null)}>
              <option value="">ללא קטגוריה</option>
              {(categories.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
          )}
        />
        <div className="grid gap-s1">
          <label htmlFor="event-description" className="font-bold">
            תיאור
          </label>
          <textarea
            id="event-description"
            rows={3}
            maxLength={5000}
            className="w-full min-h-[96px] rounded-md border border-control-border bg-panel text-text px-s3 py-s2 resize-y"
            {...form.register('description')}
          />
        </div>

        {errorKind && (
          <ErrorNotice>
            {ERROR_TEXT[errorKind]}
            {errorKind === 'conflict' && (
              <span className="flex flex-wrap gap-s2 mt-s2">
                <Button variant="outline" onClick={() => void loadLatest()}>
                  טעינת הגרסה העדכנית
                </Button>
                <Button variant="outline" onClick={() => void keepMine()}>
                  שמירת השינויים שלי בכל זאת
                </Button>
              </span>
            )}
          </ErrorNotice>
        )}

        <div className="flex flex-wrap gap-s2">
          <Button type="submit" variant="primary" loading={isSubmitting}>
            שמירה
          </Button>
          <Link to={back} className={buttonClasses('outline')}>
            ביטול
          </Link>
          {event && (
            <Button variant="danger" className="ms-auto" loading={m.remove.isPending} onClick={() => setAsking(true)}>
              מחיקה
            </Button>
          )}
        </div>
      </form>
      {unsaved.dialog}
      <ConfirmDialog open={asking} title="למחוק את האירוע?" confirmLabel="מחיקת האירוע" danger onConfirm={() => void remove()} onCancel={() => setAsking(false)}>
        <p className="m-0">אי אפשר לשחזר אירוע שנמחק.</p>
      </ConfirmDialog>
    </div>
  );
}
