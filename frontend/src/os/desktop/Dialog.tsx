import { useEffect, useId, useRef, type ReactNode } from "react";
import { Button } from "../../ui";

/** Native modal dialog: focus trapping and Escape come with it. */
export function Dialog({ title, open, onClose, children, actions, wide }: {
  title: string; open: boolean; onClose: () => void; children: ReactNode;
  /** Replaces the single Done button. */
  actions?: ReactNode;
  /** Room for a tour or a long list. */
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal();
    else if (!open && ref.current?.open) ref.current.close();
  }, [open]);
  return (
    <dialog ref={ref} className="os-surface os-dialog" data-wide={wide || undefined} data-level="3" aria-labelledby={titleId} onClose={onClose}>
      <div className="os-pad os-stack">
        <h2 className="os-title-3" id={titleId}>{title}</h2>
        {children}
        {actions ?? <Button variant="primary" onClick={onClose}>Done</Button>}
      </div>
    </dialog>
  );
}
