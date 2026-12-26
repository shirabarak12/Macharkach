import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { aiErrorText, type Answer, type BrainDump } from '@shared/brain-dump';
import { useDumpMutations } from './api';

/** One request to the AI that can be cancelled. Leaving the screen cancels it too. */
export function useExtract(onDone: (dump: BrainDump) => void) {
  const { extract } = useDumpMutations();
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const start = async (input: { body: string; answers: Answer[]; replaces: string | null }) => {
    setError(null);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const dump = await extract.mutateAsync({ ...input, signal: controller.signal });
      if (!controller.signal.aborted) onDone(dump);
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'cancelled')) setError(aiErrorText(e));
    }
  };
  return { start, cancel: () => abort.current?.abort(), busy: extract.isPending, error };
}
