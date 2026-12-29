import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import FullCalendar, { useCalendarController, type EventApi, type EventInput } from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/react/daygrid';
import timeGridPlugin from '@fullcalendar/react/timegrid';
import interactionPlugin, { Draggable } from '@fullcalendar/react/interaction';
import classicTheme from '@fullcalendar/react/themes/classic';
import he from '@fullcalendar/react/locales/he';
import '@fullcalendar/react/skeleton.css';
import '@fullcalendar/react/themes/classic/theme.css';
import './calendar.css';
import { useToast } from '@/components/ui/toast';
import { useCategories } from '@/features/categories/api';
import { useTaskMutations } from '@/features/tasks/api';
import { useToday } from '@/features/tasks/use-today';
import { usePostponeGuard } from '@/features/postpone/use-postpone-guard';
import type { Task } from '@/lib/types';
import {
  DEFAULT_TASK_MINUTES,
  addMinutes,
  calendarItems,
  eventFormToFields,
  eventToForm,
  freeWindows,
  minutesBetween,
  moveEvent,
  moveTask,
  timeWarnings,
  type AvailabilityRow,
  type CalendarData,
  type CalendarItem,
  type EventForm,
} from '@shared/calendar';
import { PAST_DATE_TEXT, TASK_ERROR_TEXT, classifyTaskError, formToFields, taskToForm, type TaskForm } from '@shared/tasks';
import { isPostponement, lateWarning } from '@shared/postpone';
import { addDays, utcToZoned } from '@shared/zoned';
import { useEventMutations } from './api';
import { dayText, itemPath, whenText, type View } from './view';

const FC_VIEW: Record<View, string> = { day: 'timeGridDay', week: 'timeGridWeek', month: 'dayGridMonth' };
const HOUR = { hour: '2-digit', minute: '2-digit', hour12: false } as const;

/** "א׳" */
const WEEKDAY = new Intl.DateTimeFormat('he-IL', { weekday: 'narrow', timeZone: 'UTC' });

type Props = {
  view: View;
  day: string;
  data: CalendarData<Task> | undefined;
  items: CalendarItem[];
  clashing: Array<[CalendarItem, CalendarItem]>;
  hours: AvailabilityRow[];
  /** The address of this view, to come back to. */
  from: string;
  onDay: (day: string) => void;
  /** The tasks that can be dragged into the calendar. */
  children: ReactNode;
};

/**
 * The grid itself (FullCalendar), loaded only on this screen. It gets the user's clock as if it were UTC,
 * so the change to summer time never moves an item.
 */
export default function CalendarGrid({ view, day, data, items, clashing, hours, from, onDay, children }: Props) {
  const { tz, today } = useToday();
  const categories = useCategories();
  const tasks = useTaskMutations();
  const events = useEventMutations();
  const toast = useToast();
  const navigate = useNavigate();
  const guard = usePostponeGuard();
  const controller = useCalendarController();
  const gridRef = useRef<HTMLDivElement>(null);
  const waitingRef = useRef<HTMLDivElement>(null);
  const [initial] = useState({ view, day });

  useEffect(() => {
    controller.changeView(FC_VIEW[view]);
    controller.gotoDate(day);
  }, [controller, view, day]);

  // The hours scroll inside the grid. On an empty day there is nothing in it to focus, so the area itself takes the keyboard.
  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      for (const el of gridRef.current?.querySelectorAll<HTMLElement>('div') ?? []) {
        if (el.scrollHeight <= el.clientHeight || getComputedStyle(el).overflowY !== 'auto') continue;
        el.tabIndex = 0;
        // Something that takes focus must be a real part of the table: the scrolling area becomes the group of its row.
        el.parentElement?.closest('[role=rowgroup]')?.setAttribute('role', 'presentation');
        el.setAttribute('role', 'rowgroup');
      }
    });
    return () => window.cancelAnimationFrame(id);
  }, [view, day, items]);

  useEffect(() => {
    if (!waitingRef.current) return;
    const draggable = new Draggable(waitingRef.current, {
      itemSelector: '[data-task-id]',
      eventData: (el) => ({ title: el.dataset.title ?? '', create: false, duration: { minutes: DEFAULT_TASK_MINUTES } }),
    });
    return () => draggable.destroy();
  }, []);

  const inputs = useMemo(() => {
    const colors = new Map((categories.data ?? []).map((c) => [c.id, c]));
    const clashes = new Set(clashing.flat().map((i) => i.key));
    return items.map((i): EventInput => {
      const category = i.categoryId ? colors.get(i.categoryId) : undefined;
      return {
        id: i.key,
        title: i.title,
        start: i.start,
        end: i.end,
        allDay: i.allDay,
        color: `var(--cat-${category?.color ?? 'general'})`,
        className: `cal-item cal-${i.kind}${i.done ? ' cal-done' : ''}${!i.allDay && minutesBetween(i.start, i.end) <= 30 ? ' cal-short' : ''}`,
        editable: i.kind === 'event' || i.kind === 'task',
        durationEditable: i.kind === 'event' || (i.kind === 'task' && !i.allDay),
        interactive: true,
        extendedProps: { item: i, category: category?.name, clash: clashes.has(i.key) },
      };
    });
  }, [items, categories.data, clashing]);

  const businessHours = useMemo(() => {
    const windows = [0, 1, 2, 3, 4, 5, 6].flatMap((d) => freeWindows(hours, d).map((w) => ({ daysOfWeek: [d], startTime: w.start, endTime: w.end })));
    return windows.length ? windows : false;
  }, [hours]);

  const saveTask = (task: Task, form: TaskForm, version: number) => tasks.save.mutateAsync({ id: task.id, fields: formToFields(form, tz), expectedVersion: version });

  /** Places a task or an event. `minutes`: only when its length was changed. */
  const place = async (key: string, to: { start: string; end: string | null; allDay: boolean }, resized: boolean, revert: () => void) => {
    const startDay = to.start.slice(0, 10);
    const old = items.find((i) => i.key === key);
    if (startDay < today && old?.start.slice(0, 10) !== startDay) {
      revert();
      return toast.show({ text: PAST_DATE_TEXT });
    }
    const id = key.slice(key.indexOf(':') + 1);
    try {
      let undo: () => Promise<unknown>;
      let title: string;
      let late: string | null = null;
      if (key.startsWith('event:')) {
        const event = data?.events.find((e) => e.id === id);
        if (!event) return revert();
        const before = eventToForm(event, tz);
        // An event that becomes one of hours gets one hour.
        const end = to.end ?? (to.allDay ? addDays(startDay, 1) : addMinutes(to.start, 60));
        const save = (form: EventForm, expectedVersion: number) => events.save.mutateAsync({ id, fields: eventFormToFields(form, tz), expectedVersion });
        const saved = await save(moveEvent(before, { ...to, end }), event.version);
        undo = () => save(before, saved.version);
        title = event.title;
      } else {
        const task = data?.tasks.find((t) => t.id === id) ?? (await tasks.fetchOne(id));
        const before = taskToForm(task, tz);
        const after = moveTask(before, to.start, resized && to.end ? minutesBetween(to.start, to.end) : undefined);
        if (!(await guard.mayPostpone(isPostponement(before.scheduledDate, startDay) ? 1 : 0, id))) return revert();
        const saved = await saveTask(task, after, task.version);
        late = lateWarning(after);
        undo = () => saveTask(task, before, saved.version);
        title = task.title;
      }
      const moved: CalendarItem = { key, kind: 'event', title, categoryId: null, done: old?.done ?? false, ...to, end: to.end ?? (to.allDay ? addDays(startDay, 1) : addMinutes(to.start, DEFAULT_TASK_MINUTES)) };
      const warnings = [...(late ? [late] : []), ...(data ? timeWarnings(moved, calendarItems(data, tz), hours) : [])];
      const canUndo = !old || old.start.slice(0, 10) >= today;
      toast.show({
        text: [`${title}: ${dayText(startDay)}, ${whenText(moved)}.`, ...warnings].join(' '),
        ...(canUndo && {
          actionLabel: 'ביטול',
          onAction: () => {
            undo().then(
              () => toast.show({ text: 'השינוי בוטל.' }),
              (e: unknown) => toast.show({ text: TASK_ERROR_TEXT[classifyTaskError(e)] }),
            );
          },
        }),
      });
    } catch (e) {
      revert();
      toast.show({ text: TASK_ERROR_TEXT[classifyTaskError(e)] });
    }
  };

  const placed = (e: EventApi, resized: boolean, revert: () => void) =>
    void place(e.id, { start: e.startStr.slice(0, e.allDay ? 10 : 16), end: e.end ? e.endStr.slice(0, e.allDay ? 10 : 16) : null, allDay: e.allDay }, resized, revert);

  const busy = tasks.save.isPending || events.save.isPending;
  return (
    <>
      <div ref={waitingRef} className="empty:hidden">{children}</div>
      <div ref={gridRef} className="cal bg-panel border border-divider rounded-lg overflow-hidden min-w-0" data-testid="calendar" data-view={view}>
        <FullCalendar
          controller={controller}
          plugins={[classicTheme, dayGridPlugin, timeGridPlugin, interactionPlugin]}
          locale={he}
          direction="rtl"
          firstDay={0}
          timeZone="UTC"
          now={() => {
            const z = utcToZoned(new Date().toISOString(), tz);
            return `${z.day}T${z.time}`;
          }}
          nowIndicator
          headerToolbar={false}
          initialView={FC_VIEW[initial.view]}
          initialDate={initial.day}
          height={view === 'month' ? 'auto' : 'min(70dvh, 720px)'}
          scrollTime="07:00"
          slotDuration="00:30"
          snapDuration="00:15"
          slotHeaderFormat={HOUR}
          eventTimeFormat={HOUR}
          dayMaxEvents={3}
          eventDisplay="block"
          eventMinHeight={24}
          timedText="לפי שעות"
          slotEventOverlap={false}
          dayHeaders={view !== 'day'}
          dayHeaderContent={(info) => (view === 'month' ? WEEKDAY.format(info.date) : <WeekDay date={info.date} />)}
          dayHeaderInnerClass="cal-day"
          dayCellTopInnerClass="cal-day"
          navLinks={view !== 'day'}
          navLinkDayClick={(date) => onDay(date.toISOString().slice(0, 10))}
          businessHours={businessHours}
          events={inputs}
          eventContrastColor="var(--ink)"
          eventContent={(info) => <ItemContent info={info.event} timeText={info.timeText} />}
          editable={!busy}
          droppable={!busy}
          eventLongPressDelay={400}
          dateClick={(info) => {
            const at = info.dateStr;
            if (at.slice(0, 10) < today) return toast.show({ text: PAST_DATE_TEXT });
            navigate(`/calendar/new?day=${at.slice(0, 10)}${info.allDay ? '' : `&time=${at.slice(11, 16)}`}${info.allDay && view !== 'month' ? '&allDay=1' : ''}`, { state: { from } });
          }}
          eventClick={(info) => {
            const item = info.event.extendedProps.item as CalendarItem;
            const path = itemPath(item);
            if (path) navigate(path, { state: { from } });
            else if (item.kind === 'google') toast.show({ text: `${item.title}: ${dayText(item.start.slice(0, 10))}, ${whenText(item)}. האירוע מ-Google, ומשנים אותו רק שם.` });
            else toast.show({ text: 'זו פעם עתידית של משימה חוזרת. אפשר יהיה לשנות אותה כשהיא תתקרב.' });
          }}
          eventDrop={(info) => placed(info.event, false, info.revert)}
          eventResize={(info) => placed(info.event, true, info.revert)}
          drop={(info) => {
            const id = info.draggedEl.dataset.taskId;
            if (id) void place(`task:${id}`, { start: info.dateStr.slice(0, info.allDay ? 10 : 16), end: null, allDay: info.allDay }, false, () => undefined);
          }}
        />
      </div>
      {guard.dialog}
    </>
  );
}

function WeekDay({ date }: { date: Date }) {
  return (
    <span className="grid justify-items-center">
      <span>{WEEKDAY.format(date)}</span>
      <span>{`${date.getUTCDate()}.${date.getUTCMonth() + 1}`}</span>
    </span>
  );
}

/** Title and hour, with words for what the colours and signs mean. */
function ItemContent({ info, timeText }: { info: EventApi; timeText: string }) {
  const { item, category, clash } = info.extendedProps as { item?: CalendarItem; category?: string; clash?: boolean };
  const kind = item?.kind === 'event' ? 'אירוע' : item?.kind === 'google' ? 'אירוע מ-Google, לקריאה בלבד' : item?.kind === 'planned' ? 'פעם עתידית של משימה חוזרת' : 'משימה';
  return (
    <span className="cal-text">
      {timeText && <span className="cal-time">{timeText.replace(/\b\d:/g, '0$&')} </span>}
      {item?.done && <span aria-hidden="true">✓ </span>}
      {clash && <span aria-hidden="true">⚠ </span>}
      {item?.kind === 'google' && <span className="cal-google-mark" aria-hidden="true">Google </span>}
      <span className="cal-title">{info.title}</span>
      {item && (
        <span className="sr-only">
          , {[kind, category, item.done && (item.kind === 'event' ? 'קרה' : 'הושלמה'), clash && 'יש עוד משהו באותה שעה'].filter(Boolean).join(', ')}
        </span>
      )}
    </span>
  );
}
