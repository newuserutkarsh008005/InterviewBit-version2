import type { ReactNode } from "react";
import { Button, EmptyState, Loading, type IconName } from "../ui";
import { useShell } from "./context.ts";
import "./apps.css";

/** Shared frame for native apps; `name` scopes each app's own identity in apps.css. */
export function App({ name, title, meta, actions, children }: { name: string; title: string; meta?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="os-native" data-app-view={name}>
      <header className="app-head">
        <div className="app-title"><h1>{title}</h1>{meta && <p>{meta}</p>}</div>
        {actions && <div className="app-actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

/** Like SignedIn, but content that is already on screen stays when the session ends, so work in progress is never hidden. */
export function SignedInUnless({ keep, what, children }: { keep: boolean; what: string; children: ReactNode }) {
  return keep ? <>{children}</> : <SignedIn what={what}>{children}</SignedIn>;
}

/** Renders `children` only for a signed-in user, and says why when it cannot. */
export function SignedIn({ what, children }: { what: string; children: ReactNode }) {
  const { user, session, signIn } = useShell();
  if (user) return <>{children}</>;
  if (session.status === "loading") return <Loading label="Checking your session" />;
  if (session.status === "unavailable") return <EmptyState tone="error" icon="alert" title="Service unreachable" description={`The server did not answer, so ${what.charAt(0).toLowerCase()}${what.slice(1)} cannot be loaded.`} />;
  return <EmptyState icon="inbox" title="Sign in to continue" description={`Sign in to see ${what.charAt(0).toLowerCase()}${what.slice(1)}.`} action={<Button variant="primary" onClick={signIn}>Sign in with Google</Button>} />;
}

export function Resource<T>({ state, label, children }: { state: { data: T | undefined; error?: string; loading: boolean; reload: () => void }; label: string; children: (data: T) => ReactNode }) {
  const retry = <Button onClick={state.reload}>Try again</Button>;
  if (state.data !== undefined) return <>{state.error && <p className="app-alert" role="alert">Could not refresh: {state.error} {retry}</p>}{children(state.data)}</>;
  if (state.error) return <EmptyState tone="error" icon="alert" title={`Could not load ${label}`} description={state.error} action={retry} />;
  return <Loading label={`Loading ${label}`} />;
}

/** A feature the server cannot support yet: says what is missing, and offers what does work. */
export function Unavailable({ icon, title, missing, children }: { icon: IconName; title: string; missing: string; children?: ReactNode }) {
  return (
    <div className="app-unavailable">
      <EmptyState icon={icon} title={title} description={missing} />
      {children && <div className="os-row app-unavailable-actions">{children}</div>}
    </div>
  );
}

export const Difficulty = ({ level }: { level: string }) => <span className="app-difficulty" data-level={level.toLowerCase()}>{level.toLowerCase()}</span>;

/** Arrow-key movement between the buttons of a list, so long lists are usable without a pointer. */
export function listKeys(event: React.KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), a[href]")];
  const at = buttons.indexOf(document.activeElement as HTMLElement);
  if (at === -1) return;
  const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : Math.min(buttons.length - 1, Math.max(0, at + (event.key === "ArrowDown" ? 1 : -1)));
  buttons[next]?.focus();
  event.preventDefault();
}

export const verdictLabel = (value: string | null | undefined) => (value ?? "").toLowerCase().replaceAll("_", " ");
