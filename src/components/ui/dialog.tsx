import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from './button';

type Props = {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/** Native <dialog>: focus is trapped and Escape closes it. */
export function ConfirmDialog({ open, title, children, confirmLabel, cancelLabel = 'ביטול', danger, busy, onConfirm, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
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
      aria-labelledby="confirm-title"
      className="m-auto rounded-lg border border-divider bg-panel text-text p-s5 w-[min(92vw,420px)] shadow-[var(--shadow-dialog)] backdrop:bg-ink/40"
    >
      <h2 id="confirm-title" className="text-sub mb-s3">
        {title}
      </h2>
      <div className="mb-s5">{children}</div>
      <div className="flex gap-s2 justify-end flex-wrap">
        <Button variant="outline" onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}
