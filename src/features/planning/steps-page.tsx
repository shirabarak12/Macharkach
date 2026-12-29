import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronRight, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CheckboxField } from '@/components/ui/field';
import { ErrorNotice, InfoNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { useTask } from '@/features/tasks/api';
import { useUnsaved } from '@/features/tasks/use-unsaved';
import { ApiError } from '@/lib/api';
import type { Task } from '@/lib/types';
import { durationText, stepsErrorText, type Steps } from '@shared/planning';
import { classifyTaskError, TASK_ERROR_TEXT } from '@shared/tasks';
import { useStepsMutations } from './api';

/** /tasks/:id/steps: the AI proposes small steps for a task. The approved ones become its subtasks. */
export function StepsPage() {
  const { id = '' } = useParams();
  const task = useTask(id);
  return (
    <div className="grid gap-s5 max-w-[640px]">
      <Link to={task.data ? `/tasks/${id}` : '/tasks'} className="inline-flex items-center gap-s1 min-h-touch no-underline text-text font-bold w-fit">
        <ChevronRight className="size-5" aria-hidden={true} />
        {task.data ? 'חזרה למשימה' : 'חזרה למשימות'}
      </Link>
      <h1 className="text-title">פירוק לצעדים קטנים</h1>
      {task.isPending ? (
        <Loading />
      ) : task.isError ? (
        <ErrorNotice onRetry={() => void task.refetch()}>לא הצלחנו לטעון את המשימה.</ErrorNotice>
      ) : !task.data || task.data.parent_id ? (
        <ErrorNotice>המשימה לא נמצאה. ייתכן שנמחקה.</ErrorNotice>
      ) : (
        <Breakdown task={task.data} />
      )}
    </div>
  );
}

type Step = { title: string; chosen: boolean };

function Breakdown({ task }: { task: Task }) {
  const { ask, add } = useStepsMutations(task);
  const navigate = useNavigate();
  const toast = useToast();
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [minutes, setMinutes] = useState<Steps['minutes']>(null);
  const [withMinutes, setWithMinutes] = useState(true);
  const [edited, setEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const start = async () => {
    setError(null);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const answer = await ask.mutateAsync(controller.signal);
      setSteps(answer.steps.map((title) => ({ title, chosen: true })));
      setMinutes(task.duration_minutes ? null : answer.minutes); // a length the user wrote is not replaced
      setEdited(false);
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'cancelled')) setError(stepsErrorText(e));
    }
  };
  const chosen = (steps ?? []).filter((s) => s.chosen && s.title.trim());
  const formRef = useRef<HTMLFormElement>(null);
  const unsaved = useUnsaved(edited, () => formRef.current?.requestSubmit(), 'suggestions');
  const save = async () => {
    setError(null);
    if (!chosen.length) return setError('לא נבחר אף צעד. אפשר לסמן לפחות אחד.');
    try {
      await add.mutateAsync({ titles: chosen.map((s) => s.title.trim()), minutes: withMinutes ? minutes : null });
      unsaved.release();
      toast.show({ text: chosen.length === 1 ? 'צעד אחד נוסף למשימה.' : `${chosen.length} צעדים נוספו למשימה.` });
      navigate(`/tasks/${task.id}`);
    } catch (e) {
      const kind = classifyTaskError(e);
      setError(kind === 'conflict' ? 'המשימה השתנתה בינתיים. היא התעדכנה כאן, ואפשר לאשר שוב.' : TASK_ERROR_TEXT[kind]);
    }
  };
  const change = (index: number, value: Partial<Step>) => {
    setEdited(true);
    setSteps((all) => (all ?? []).map((s, i) => (i === index ? { ...s, ...value } : s)));
  };

  return (
    <form
      ref={formRef}
      noValidate
      className="grid gap-s4"
      onSubmit={(e) => {
        e.preventDefault();
        void (steps ? save() : start());
      }}
    >
      <p className="m-0 text-card font-bold break-words">{task.title}</p>
      {!steps && !ask.isPending && (
        <p className="m-0">ה-AI יציע כמה צעדים קטנים, ורק מה שמאשרים נוסף למשימה. שם המשימה והתיאור נשלחים ל-AI של Google.</p>
      )}
      {ask.isPending ? (
        <div className="grid justify-items-center gap-s2">
          <Loading label="ה-AI מפרק את המשימה…" />
          <Button onClick={() => abort.current?.abort()}>ביטול</Button>
        </div>
      ) : (
        <>
          {steps && (
            <>
              <InfoNotice>הצעת AI, אפשר לערוך לפני שמירה.</InfoNotice>
              <ul className="list-none m-0 p-0 grid gap-s2" data-testid="steps">
                {steps.map((s, i) => (
                  <li key={i} className="flex items-center gap-s2">
                    <label className="grid place-items-center size-touch shrink-0 cursor-pointer">
                      <input type="checkbox" checked={s.chosen} onChange={(e) => change(i, { chosen: e.target.checked })} aria-label={`להוסיף: ${s.title}`} />
                    </label>
                    <input
                      value={s.title}
                      maxLength={200}
                      aria-label={`צעד ${i + 1}`}
                      onChange={(e) => change(i, { title: e.target.value })}
                      className="flex-1 min-w-0 min-h-touch rounded-md border border-control-border bg-panel text-text px-s3"
                    />
                  </li>
                ))}
              </ul>
              {minutes !== null && (
                <CheckboxField label={`לשמור גם הערכת זמן: ${durationText(minutes)}`} checked={withMinutes} onChange={(e) => setWithMinutes(e.target.checked)} />
              )}
            </>
          )}
          {error && <ErrorNotice>{error}</ErrorNotice>}
          <div className="flex flex-wrap gap-s2">
            {steps && (
              <Button type="submit" variant="primary" loading={add.isPending}>
                הוספה למשימה ({chosen.length})
              </Button>
            )}
            <Button type={steps ? 'button' : 'submit'} variant={steps ? 'outline' : 'primary'} onClick={steps ? () => void start() : undefined}>
              <Sparkles className="size-5" aria-hidden={true} />
              {steps ? 'הצעה אחרת' : 'הצעה לצעדים'}
            </Button>
          </div>
        </>
      )}
      {unsaved.dialog}
    </form>
  );
}
