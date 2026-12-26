import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Button } from './button';

type ShellProps = { open: boolean; title: string; onCancel: () => void; children: ReactNode };

/** Native <dialog>: focus is trapped and Escape closes it. */
export function DialogShell({ open, title, onCancel, children }: ShellProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      aria-labelledby={titleId}
      className="m-auto rounded-lg border border-divider bg-panel text-text p-s5 w-[min(92vw,420px)] shadow-[var(--shadow-dialog)] backdrop:bg-ink/60"
    >
      <h2 id={titleId} className="text-sub mb-s3">
        {title}
      </h2>
      {children}
    </dialog>
  );
}

type ConfirmProps = ShellProps & {
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
};

export function ConfirmDialog({ children, confirmLabel, cancelLabel = 'ביטול', danger, busy, onConfirm, ...shell }: ConfirmProps) {
  return (
    <DialogShell {...shell}>
      <div className="mb-s5">{children}</div>
      <div className="flex gap-s2 justify-end flex-wrap">
        <Button variant="outline" onClick={shell.onCancel}>
          {cancelLabel}
        </Button>
        <Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </DialogShell>
  );
}

type ChoiceProps<T extends string> = ShellProps & {
  choices: ReadonlyArray<{ id: T; label: string }>;
  danger?: boolean;
  busy?: boolean;
  onChoose: (id: T) => void;
};

/** A question with a few answers, one button each. */
export function ChoiceDialog<T extends string>({ children, choices, danger, busy, onChoose, ...shell }: ChoiceProps<T>) {
  return (
    <DialogShell {...shell}>
      <div className="mb-s4">{children}</div>
      <div className="grid gap-s2">
        {choices.map((c) => (
          <Button key={c.id} variant={danger ? 'danger' : 'outline'} disabled={busy} onClick={() => onChoose(c.id)}>
            {c.label}
          </Button>
        ))}
        <Button variant="ghost" onClick={shell.onCancel}>
          ביטול
        </Button>
      </div>
    </DialogShell>
  );
}
