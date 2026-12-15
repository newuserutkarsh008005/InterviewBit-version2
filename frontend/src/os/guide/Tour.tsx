import { useEffect, useMemo, useState } from "react";
import { Button, Icon } from "../../ui";
import { Dialog } from "../desktop/Dialog.tsx";
import { useShell } from "../../apps/context.ts";
import { visibleApps } from "../desktop/apps.ts";
import { buildTour, outline } from "./guide.ts";

/** A step-by-step tour of the whole site. Opening an app from it closes the tour (a dialog blocks the page behind it), then launches or focuses that app's window. */
export function Tour({ open, onClose, openApp }: { open: boolean; onClose: () => void; openApp: (id: string) => void }) {
  const { user } = useShell();
  const steps = useMemo(() => buildTour(visibleApps(user)), [user?.role]);
  const [at, setAt] = useState(0);
  useEffect(() => { if (open) setAt(0); }, [open]);
  const step = steps[at]!, last = at === steps.length - 1;
  return (
    <Dialog title="Site tour" open={open} onClose={onClose} wide actions={
      <div className="os-row" style={{ justifyContent: "space-between" }}>
        <Button onClick={() => setAt(at - 1)} disabled={at === 0}>Back</Button>
        <span className="os-tour-progress" aria-live="polite">Step {at + 1} of {steps.length}</span>
        {last ? <Button variant="primary" onClick={onClose}>Finish</Button> : <Button variant="primary" onClick={() => setAt(at + 1)}>Next</Button>}
      </div>
    }>
      <div className="os-tour">
        <nav className="os-tour-nav" aria-label="Tour contents">
          {outline(steps).map((s) => (
            <Button key={s.index} variant="quiet" aria-current={s.index === at ? "step" : undefined} data-active={s.index === at || undefined} onClick={() => setAt(s.index)}>{s.title}</Button>
          ))}
        </nav>
        <div className="os-tour-body" tabIndex={-1} key={at}>
          <h3 className="os-title-3">{step.title}</h3>
          {step.kind === "apps" ? (
            <>
              {step.blurb && <p className="os-body">{step.blurb}</p>}
              <ul className="os-tour-apps">
                {step.apps.map(({ app, what, tryIt }) => (
                  <li key={app.id} className="os-tour-app">
                    <h4 className="os-body"><Icon name={app.icon} />{app.label}</h4>
                    <p className="os-body">{what}</p>
                    {tryIt && <p className="os-small">Try: {tryIt}</p>}
                    <div><Button icon={app.icon} onClick={() => { onClose(); openApp(app.id); }}>Open {app.label}</Button></div>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <ul className="os-tour-points">{step.points.map((p) => <li key={p} className="os-body">{p}</li>)}</ul>
          )}
        </div>
      </div>
    </Dialog>
  );
}
