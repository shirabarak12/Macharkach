import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import { LOADS, MOODS } from '@shared/mood';
import { useMoodMutations } from './api';

const box =
  'has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus has-[:focus-visible]:outline-offset-2 grid justify-items-center content-center min-h-touch rounded-md border cursor-pointer text-center';

type Props = { onSaved?: () => void; onSkip: () => void };

/** S13: five faces with a word, and a load of 1 to 5. Either one is enough, and skipping changes nothing. */
export function MoodForm({ onSaved, onSkip }: Props) {
  const { save } = useMoodMutations();
  const toast = useToast();
  const [mood, setMood] = useState<number | null>(null);
  const [load, setLoad] = useState<number | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const submit = () => {
    if (mood === null && load === null) return setFailure('אפשר לבחור מצב רוח, עומס או את שניהם.');
    setFailure(null);
    save.mutate(
      { mood, load },
      {
        onSuccess: () => {
          setMood(null);
          setLoad(null);
          toast.show({ text: 'הדיווח נשמר.' });
          onSaved?.();
        },
        onError: () => setFailure('לא הצלחנו לשמור את הדיווח. אפשר לנסות שוב.'),
      },
    );
  };

  return (
    <form
      noValidate
      className="grid gap-s4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <fieldset className="border-0 p-0 m-0 min-w-0">
        <legend className="font-bold mb-s2">מצב רוח</legend>
        <div className="grid grid-cols-5 gap-s1">
          {MOODS.map((m) => (
            <label key={m.id} className={cn(box, 'pastel text-ink py-s2', m.tone, mood === m.id ? 'border-ink border-2 font-bold' : 'border-transparent')}>
              <input type="radio" name="mood" className="sr-only" checked={mood === m.id} onChange={() => setMood(m.id)} />
              <span className="text-title" aria-hidden="true">
                {m.face}
              </span>
              <span className="text-xs">
                {mood === m.id && <span aria-hidden="true">✓ </span>}
                {m.label}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="border-0 p-0 m-0 min-w-0">
        <legend className="font-bold mb-s2">עומס</legend>
        <div className="grid grid-cols-5 gap-s1">
          {LOADS.map((n) => (
            <label key={n} className={cn(box, load === n ? 'bg-lavender text-ink border-text border-2 font-bold' : 'bg-panel border-control-border')}>
              <input type="radio" name="load" className="sr-only" aria-label={`עומס ${n}`} checked={load === n} onChange={() => setLoad(n)} />
              <span>{n}</span>
            </label>
          ))}
        </div>
        <p className="m-0 mt-s1 flex justify-between text-sm text-secondary" aria-hidden="true">
          <span>נמוך</span>
          <span>גבוה</span>
        </p>
      </fieldset>
      {failure && <ErrorNotice>{failure}</ErrorNotice>}
      <div className="flex flex-wrap gap-s2">
        <Button type="submit" variant="primary" loading={save.isPending}>
          שמירת הדיווח
        </Button>
        <Button variant="ghost" onClick={onSkip}>
          דילוג
        </Button>
      </div>
    </form>
  );
}
