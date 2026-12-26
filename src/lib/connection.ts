import { useSyncExternalStore } from 'react';

// Whether the server answers. While it does not, it is asked again every few seconds, so nobody has to reload the page.
const RETRY_MS = 3000;

let lost = false;
let timer: number | undefined;
const listeners = new Set<() => void>();

function set(value: boolean) {
  if (lost === value) return;
  lost = value;
  listeners.forEach((l) => l());
}

export async function checkConnection(): Promise<void> {
  window.clearTimeout(timer);
  const ok = await fetch('/api/health', { cache: 'no-store' }).then((r) => r.ok, () => false);
  if (ok) set(false);
  else timer = window.setTimeout(() => void checkConnection(), RETRY_MS);
}

/** Called when a request got no answer. */
export function connectionLost() {
  if (lost) return;
  set(true);
  timer = window.setTimeout(() => void checkConnection(), RETRY_MS);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Resolves when the server answers again. */
export function untilConnected(): Promise<void> {
  return new Promise((resolve) => {
    if (!lost) return resolve();
    const stop = subscribe(() => {
      stop();
      resolve();
    });
  });
}

export const useConnectionLost = () => useSyncExternalStore(subscribe, () => lost);
