import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Sparkles, StickyNote, Trash2 } from 'lucide-react';
import { useAuth } from '@/app/auth-context';
import { Button, buttonClasses } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { ErrorNotice, InfoNotice, Loading } from '@/components/ui/status';
import { TextArea } from '@/components/ui/text-area';
import { useToast } from '@/components/ui/toast';
import { useNoteMutations } from '@/features/notes/api';
import { useToday } from '@/features/tasks/use-today';
import { DUMP_MAX } from '@shared/brain-dump';
import { utcToZoned } from '@shared/zoned';
import { useAiStatus, useDumpMutations, useDumps, type DumpSummary } from './api';
import { readDraft, writeDraft } from './draft';
import { useExtract } from './use-extract';

/** S07: write everything at once and get suggestions. Without AI the text can still be saved as a note. */
export function BrainDumpPage() {
  const userId = useAuth().session?.user.id ?? '';
  const status = useAiStatus();
  const notes = useNoteMutations();
  const toast = useToast();
  const navigate = useNavigate();
  const [text, setText] = useState(() => readDraft(userId));
  const [missing, setMissing] = useState(false);
  const [noteFailed, setNoteFailed] = useState(false);

  const change = (value: string) => {
    setText(value);
    setMissing(false);
    writeDraft(userId, value);
  };
  const extract = useExtract((dump) => {
    writeDraft(userId, '');
    navigate(`/brain-dump/${dump.id}`);
  });
  const sort = () => (text.trim() ? void extract.start({ body: text, answers: [], replaces: null }) : setMissing(true));
  const saveNote = () => {
    if (!text.trim()) return setMissing(true);
    setNoteFailed(false);
    notes.save.mutate(
      { id: null, body: text, expectedVersion: null },
      {
        onSuccess: () => {
          change('');
          toast.show({ text: 'הטקסט נשמר בפתקים.' });
        },
        onError: () => setNoteFailed(true),
      },
    );
  };
  const ai = status.data;
  const usable = !ai || (ai.enabled && ai.connected);

  return (
    <div className="grid gap-s5 max-w-[640px]">
      <header className="flex items-center justify-between gap-s3 flex-wrap">
        <h1 className="text-title">תעשה לי סדר</h1>
        <Link to="/notes" className={buttonClasses('outline')}>
          <StickyNote className="size-5" aria-hidden={true} />
          הפתקים שלי
        </Link>
      </header>
      <p className="m-0">כותבים הכול, גם בלי סדר: מה צריך לעשות, מתי, ומה סתם עובר בראש. מקבלים הצעות, ורק מה שמאשרים נשמר.</p>
      {!usable && (
        <InfoNotice>
          {ai?.enabled ? (
            'ההצעות של ה-AI עוד לא זמינות. בינתיים אפשר לשמור את הטקסט כפתק.'
          ) : (
            <>
              ה-AI כבוי, ואפשר לשמור את הטקסט כפתק. <Link to="/settings/ai">הפעלת ה-AI בהגדרות</Link>
            </>
          )}
        </InfoNotice>
      )}
      <form
        noValidate
        className="grid gap-s3"
        onSubmit={(e) => {
          e.preventDefault();
          if (usable) sort();
          else saveNote();
        }}
      >
        <TextArea
          label="מה יש בראש?"
          rows={8}
          maxLength={DUMP_MAX}
          value={text}
          readOnly={extract.busy}
          error={missing ? 'עוד לא נכתב כאן כלום' : undefined}
          placeholder="למשל: מחר ב-10 רופא שיניים, לקנות מתנה לאמא עד יום חמישי, ואולי כדאי ללמוד גיטרה"
          hint={usable ? 'הטקסט נשלח ל-AI של Google. לא כדאי לכתוב בו פרטים אישיים אמיתיים.' : undefined}
          onChange={(e) => change(e.target.value)}
        />
        {extract.error && <ErrorNotice>{extract.error}</ErrorNotice>}
        {noteFailed && <ErrorNotice>לא הצלחנו לשמור את הפתק. הטקסט נשאר כאן, ואפשר לנסות שוב.</ErrorNotice>}
        {extract.busy ? (
          <div className="grid justify-items-center gap-s2">
            <Loading label="ה-AI מסדר את הטקסט…" />
            <Button onClick={extract.cancel}>ביטול</Button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-s2">
            {usable && (
              <Button type="submit" variant="primary">
                <Sparkles className="size-5" aria-hidden={true} />
                סידור לרשימה
              </Button>
            )}
            <Button type={usable ? 'button' : 'submit'} variant={usable ? 'outline' : 'primary'} loading={notes.save.isPending} onClick={usable ? saveNote : undefined}>
              שמירה כפתק
            </Button>
          </div>
        )}
      </form>
      <DumpHistory />
    </div>
  );
}

/** What was written before. Deleting it leaves the approved tasks and notes. */
export function DumpHistory() {
  const { tz, today } = useToday();
  const list = useDumps();
  const { remove } = useDumpMutations();
  const toast = useToast();
  const [asking, setAsking] = useState<DumpSummary | 'all' | null>(null);
  if (list.isPending) return <Loading />;
  if (list.isError) return <ErrorNotice onRetry={() => void list.refetch()}>לא הצלחנו לטעון את ההיסטוריה.</ErrorNotice>;
  if (!list.data.length) return null;

  const when = (iso: string) => {
    const z = utcToZoned(iso, tz);
    const [, m, d] = z.day.split('-');
    return `${z.day === today ? 'היום' : `${Number(d)}.${Number(m)}`} ${z.time}`;
  };
  const confirm = () => {
    const id = asking === 'all' ? null : (asking?.id ?? null);
    remove.mutate(id, {
      onSuccess: () => toast.show({ text: 'נמחק מההיסטוריה.' }),
      onError: () => toast.show({ text: 'לא הצלחנו למחוק. אפשר לנסות שוב.' }),
    });
    setAsking(null);
  };
  return (
    <section aria-labelledby="dump-history" className="grid gap-s3 min-w-0">
      <h2 id="dump-history" className="text-sub">
        מה כתבתי קודם
      </h2>
      <ul className="list-none m-0 p-0 min-w-0 bg-panel border border-divider rounded-lg" data-testid="dump-history">
        {list.data.map((d) => (
          <li key={d.id} className="flex items-center gap-s2 px-s4 py-s2 border-b border-divider last:border-b-0">
            <div className="flex-1 min-w-0">
              <Link to={`/brain-dump/${d.id}`} className="flex items-center min-h-touch text-text">
                <span className="min-w-0 truncate">{d.body}</span>
              </Link>
              <p className="m-0 text-xs text-secondary">
                {when(d.created_at)} · {d.saved ? `נשמרו ${d.saved} מתוך ${d.total}` : 'עוד לא נשמר ממנו כלום'}
              </p>
            </div>
            <button
              type="button"
              aria-label={`מחיקה מההיסטוריה: ${d.body.slice(0, 40)}`}
              onClick={() => setAsking(d)}
              className="grid place-items-center size-touch shrink-0 rounded-md bg-transparent border-0 text-secondary cursor-pointer hover:text-danger"
            >
              <Trash2 className="size-5" aria-hidden={true} />
            </button>
          </li>
        ))}
      </ul>
      <Button variant="danger" className="w-fit" onClick={() => setAsking('all')}>
        מחיקת כל ההיסטוריה
      </Button>
      <ConfirmDialog
        open={asking !== null}
        title={asking === 'all' ? 'למחוק את כל ההיסטוריה?' : 'למחוק את הטקסט הזה?'}
        confirmLabel="מחיקה"
        danger
        onConfirm={confirm}
        onCancel={() => setAsking(null)}
      >
        <p className="m-0">משימות ופתקים שכבר אושרו יישארו. את מה שנמחק מההיסטוריה אי אפשר לשחזר.</p>
      </ConfirmDialog>
    </section>
  );
}
