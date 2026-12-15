import type { ReactNode } from "react";
import { Button, EmptyState, Loading } from "../../../ui";
import type { Failure } from "../../../services/admin.ts";
import type { Loaded } from "./useLoad.ts";

/** What the person sees when the server did not return data. Each kind of failure says what it is and what to do. */
export function FailureView({ failure, label, onRetry }: { failure: Failure; label: string; onRetry?: () => void }) {
  const retry = onRetry ? <Button onClick={onRetry}>Try again</Button> : undefined;
  switch (failure.kind) {
    case "unavailable": return <EmptyState icon="alert" title="Not available yet" description={`The server does not offer ${label} yet. This screen starts working as soon as it does; nothing is shown in the meantime.`} action={retry} />;
    case "denied": return <EmptyState tone="error" icon="alert" title="Access denied" description={failure.message || `Your account is not allowed to view ${label}.`} />;
    case "signedOut": return <EmptyState icon="inbox" title="Session ended" description="Sign in again to continue." />;
    default: return <EmptyState tone="error" icon="alert" title={`Could not load ${label}`} description={failure.message} action={retry} />;
  }
}

export function AccessDenied({ title = "Admin Console is not available", description = "This area is for administrators. Your account does not have access." }: { title?: string; description?: string }) {
  return <EmptyState icon="alert" title={title} description={description} />;
}

/** Loading, failure and success in one place. `empty` decides when a successful answer has nothing to show. */
export function Load<T>({ state, label, empty, children }: { state: Loaded<T>; label: string; empty?: (data: T) => boolean; children: (data: T) => ReactNode }) {
  if (state.failure && state.data === undefined) return <FailureView failure={state.failure} label={label} onRetry={state.reload} />;
  if (state.data === undefined) return <Loading label={`Loading ${label}`} />;
  if (empty?.(state.data)) return <EmptyState icon="inbox" title={`No ${label} yet`} description="Nothing has been recorded for this view." />;
  return <>{children(state.data)}</>;
}
