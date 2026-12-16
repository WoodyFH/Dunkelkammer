import { useEffect, useRef } from 'react';

interface Props {
  open: boolean;
  title: string;
  text: string;
  /** Die schonende Wahl steht zuerst und ist hervorgehoben. */
  keep?: { label: string; action: () => void };
  discard: { label: string; action: () => void };
  onCancel: () => void;
}

/** Rückfrage, bevor nicht gespeicherte Arbeit verloren geht. */
export function ConfirmDialog({ open, title, text, keep, discard, onCancel }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current!;
    if (open && !element.open) element.showModal();
    else if (!open && element.open) element.close();
  }, [open]);

  return (
    <dialog ref={dialog} className="confirm" aria-labelledby="confirm-title" onCancel={onCancel}>
      <h2 id="confirm-title">{title}</h2>
      <p>{text}</p>
      <div>
        {keep && (
          <button type="button" className="primary" onClick={keep.action}>
            {keep.label}
          </button>
        )}
        <button type="button" onClick={discard.action}>
          {discard.label}
        </button>
        <button type="button" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </dialog>
  );
}
