/*
 * Editor drafts: what the user typed, per account and per question or interview question.
 * Memory is the live copy, so closing a window or switching question never loses anything in this tab;
 * localStorage carries it across reloads. Starter code is never stored, so it can never overwrite a draft.
 */
export type Draft = {
  label: string;
  language: string;
  /** Code per language, only where it differs from the starter. */
  codes: Record<string, string>;
  /** What was last submitted to the server, per language. */
  submitted: Record<string, string>;
  stdin: string;
};

/** An empty language means "not chosen yet", so the account's default applies. */
export const EMPTY_DRAFT: Draft = { label: "", language: "", codes: {}, submitted: {}, stdin: "" };
const PREFIX = "ibos.draft.v1:";
export const draftKey = (owner: string, id: string) => `${PREFIX}${owner}:${id}`;

const cache = new Map<string, Draft>();
/** Drafts that only exist in memory because the browser refused to store them. */
const atRisk = new Set<string>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const strings = (value: unknown): Record<string, string> =>
  Object.fromEntries(Object.entries(Object(value)).filter((entry): entry is [string, string] => typeof entry[1] === "string"));

export function parseDraft(raw: string | null): Draft {
  let data: Record<string, unknown> = {};
  try { data = Object(JSON.parse(raw ?? "{}")); } catch { /* corrupt: start clean */ }
  return {
    label: typeof data.label === "string" ? data.label : "",
    language: typeof data.language === "string" ? data.language : "",
    codes: strings(data.codes),
    submitted: strings(data.submitted),
    stdin: typeof data.stdin === "string" ? data.stdin : "",
  };
}

/** The same object until the draft changes, as React's external-store hook requires. */
export function readDraft(key: string): Draft {
  const known = cache.get(key);
  if (known) return known;
  let raw: string | null = null;
  try { raw = localStorage.getItem(key); } catch { /* storage blocked */ }
  const draft = raw === null ? EMPTY_DRAFT : parseDraft(raw);
  cache.set(key, draft);
  return draft;
}

const isBlank = (draft: Draft) =>
  !draft.stdin && draft.language === EMPTY_DRAFT.language && !Object.keys(draft.codes).length && !Object.keys(draft.submitted).length;

function write(key: string, draft: Draft) {
  cache.set(key, draft);
  try {
    if (isBlank(draft)) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(draft));
    atRisk.delete(key);
  } catch {
    atRisk.add(key);
  }
  notify();
}

export function setCode(key: string, label: string, language: string, code: string, starter: string): void {
  const draft = readDraft(key);
  const codes = { ...draft.codes };
  if (code === starter) delete codes[language];
  else codes[language] = code;
  write(key, { ...draft, label, codes });
}

export const setLanguage = (key: string, label: string, language: string) => write(key, { ...readDraft(key), label, language });
export const setStdin = (key: string, label: string, stdin: string) => write(key, { ...readDraft(key), label, stdin });

export function markSubmitted(key: string, language: string, code: string): void {
  const draft = readDraft(key);
  write(key, { ...draft, submitted: { ...draft.submitted, [language]: code } });
}

/** Work started while signed out follows the user through sign-in, unless they already have their own. */
export function adoptGuestDraft(owner: string, id: string): void {
  if (owner === "guest" || readDraft(draftKey(owner, id)) !== EMPTY_DRAFT) return;
  const guest = readDraft(draftKey("guest", id));
  if (guest === EMPTY_DRAFT || isBlank(guest)) return;
  write(draftKey(owner, id), guest);
  // only drop the original once the copy is safely stored
  if (!atRisk.has(draftKey(owner, id))) write(draftKey("guest", id), EMPTY_DRAFT);
}

export const isUnsubmitted = (draft: Draft) =>
  draft.stdin !== "" || Object.entries(draft.codes).some(([language, code]) => draft.submitted[language] !== code);

function keysFor(owner: string): string[] {
  const prefix = draftKey(owner, "");
  const keys = new Set([...cache.keys()].filter((key) => key.startsWith(prefix)));
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) keys.add(key);
    }
  } catch { /* storage blocked */ }
  return [...keys];
}

/** Names of this account's drafts that the server does not have, open or closed. */
export const unsubmittedDrafts = (owner: string): string[] =>
  keysFor(owner).map(readDraft).filter(isUnsubmitted).map((draft) => draft.label || "Untitled");

/** This account's drafts with the question or interview they belong to. */
export const listDrafts = (owner: string): Array<Draft & { id: string }> =>
  keysFor(owner).map((key) => ({ ...readDraft(key), id: key.slice(draftKey(owner, "").length) })).filter((draft) => draft.stdin !== "" || Object.keys(draft.codes).length > 0);

export function deleteDrafts(owner: string): void {
  for (const key of keysFor(owner)) {
    cache.delete(key);
    atRisk.delete(key);
    try { localStorage.removeItem(key); } catch { /* storage blocked */ }
  }
  notify();
}

/** True when leaving the page would actually lose something. */
export const wouldLoseWork = () => [...atRisk].some((key) => isUnsubmitted(readDraft(key)));

/** Another tab changed a draft: forget our copy so both show the same text. */
export function onStorage(key: string | null): void {
  if (key?.startsWith(PREFIX) && !atRisk.has(key)) {
    cache.delete(key);
    notify();
  }
}

export function resetDraftMemory(): void {
  cache.clear();
  atRisk.clear();
}
