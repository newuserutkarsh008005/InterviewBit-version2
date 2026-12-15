import { useEffect, useLayoutEffect, useRef } from "react";
import { Button, IconButton } from "../../ui";
import { APPS } from "../desktop/apps.ts";
import { displayRect, type Size } from "./geometry.ts";
import { focused, MAX_WORKSPACES, type Action, type State, type Win } from "./state.ts";

const THUMB: Size = { w: 208, h: 132 };
const PHONE_THUMB: Size = { w: 116, h: 156 };

/** A still copy of the live window, scaled down. Inert: it is only a picture. */
function Preview({ win, bounds, mobile }: { win: Win; bounds: Size; mobile: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const thumb = mobile ? PHONE_THUMB : THUMB;
  useLayoutEffect(() => {
    const source = document.querySelector<HTMLElement>(`[data-window="${win.id}"]`);
    if (!source || !host.current) return;
    const size = displayRect(mobile ? "maximized" : win.mode, win.rect, bounds);
    const scale = Math.min(thumb.w / size.w, thumb.h / size.h);
    const copy = source.cloneNode(true) as HTMLElement;
    for (const name of ["data-window", "data-minimized", "data-away"]) copy.removeAttribute(name);
    copy.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
    copy.inert = true;
    Object.assign(copy.style, { left: `${(thumb.w - size.w * scale) / 2}px`, top: "0px", width: `${size.w}px`, height: `${size.h}px`, transform: `scale(${scale})`, zIndex: "0" });
    host.current.replaceChildren(copy);
  }, [win, bounds, mobile]);
  return <div ref={host} className="os-mc-preview" aria-hidden="true" style={{ width: thumb.w, height: thumb.h }} />;
}

type Props = { open: boolean; state: State; bounds: Size; mobile: boolean; act: (action: Action) => void; onPick: (action: Action) => void; onClose: () => void };

export function MissionControl({ open, state, bounds, mobile, act, onPick, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal();
    else if (!open && ref.current?.open) ref.current.close();
  }, [open]);
  const activeWindow = focused(state)?.id;
  // Close first: a closing dialog hands focus back to the previous window, which would raise it over the pick.
  const pick = (action: Action) => { ref.current?.close(); onPick(action); };

  return (
    <dialog ref={ref} className="os-mc" aria-label="Mission Control" onClose={onClose}>
      {open && (
        <div className="os-mc-body">
          <header className="os-mc-head">
            <h2 className="os-title-3">Mission Control</h2>
            <div className="os-row">
              <Button disabled={state.workspaces.length >= MAX_WORKSPACES} onClick={() => act({ type: "addWorkspace" })}>New workspace</Button>
              <Button variant="primary" onClick={onClose}>Done</Button>
            </div>
          </header>
          {state.workspaces.map((workspace) => {
            const windows = state.windows.filter((win) => win.workspaceId === workspace.id);
            const current = workspace.id === state.active;
            const commit = (input: HTMLInputElement) => {
              act({ type: "rename", workspaceId: workspace.id, name: input.value });
              if (!input.value.trim()) input.value = workspace.name;
            };
            return (
              <section key={workspace.id} className="os-surface os-mc-space" data-current={current || undefined} aria-label={workspace.name}>
                <div className="os-mc-space-head">
                  <input className="os-mc-name" aria-label="Workspace name" defaultValue={workspace.name} maxLength={40}
                    onBlur={(e) => commit(e.currentTarget)} onKeyDown={(e) => { if (e.key === "Enter") commit(e.currentTarget); }} />
                  {current ? <span className="os-mc-badge">Current</span> : <Button onClick={() => pick({ type: "switch", workspaceId: workspace.id })}>Switch</Button>}
                  <IconButton icon="close" label={`Delete ${workspace.name}`} disabled={state.workspaces.length === 1} onClick={() => act({ type: "removeWorkspace", workspaceId: workspace.id })} />
                </div>
                {windows.length === 0 ? <p className="os-small">No open windows.</p> : (
                  <ul className="os-mc-windows">
                    {windows.map((win) => {
                      const title = APPS.find((app) => app.id === win.appId)!.label;
                      return (
                        <li key={win.id} data-active={win.id === activeWindow || undefined} data-minimized={win.minimized || undefined}>
                          <button type="button" className="os-mc-card" aria-label={`Show ${title}${win.minimized ? ", minimized" : ""}`} onClick={() => pick({ type: "focus", id: win.id })}>
                            <Preview win={win} bounds={bounds} mobile={mobile} />
                            <span className="os-mc-title">{title}{win.minimized && <span className="os-mc-badge">Minimized</span>}</span>
                          </button>
                          <div className="os-mc-tools">
                            <select aria-label={`Move ${title} to workspace`} value={win.workspaceId} onChange={(e) => act({ type: "move", id: win.id, workspaceId: e.target.value })}>
                              {state.workspaces.map((ws) => <option key={ws.id} value={ws.id}>{ws.name}</option>)}
                            </select>
                            <IconButton icon="close" label={`Close ${title}`} onClick={() => act({ type: "close", id: win.id })} />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </dialog>
  );
}
