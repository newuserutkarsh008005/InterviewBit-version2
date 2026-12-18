import { useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../api.ts";
import { deleteDrafts, listDrafts } from "../os/drafts/store.ts";
import { MAGNIFICATION_MAX, SIZE } from "../os/dock/settings.ts";
import { mergeItems, parseItems, readItems } from "../os/local/collection.ts";
import { FONT } from "../os/look/look.ts";
import { enterFullscreen, exitFullscreen } from "../os/look/fullscreen.ts";
import { LANGUAGES } from "./languages.ts";
import { setImage, shrinkImage, useImage, type ImageKind } from "../os/look/images.ts";
import type { User } from "../os/session/session.ts";
import { Button, SCENES, SegmentedControl, Switch, TextField, Wallpaper } from "../ui";
import { clearThreads } from "./assistant/thread.ts";
import { useShell } from "./context.ts";
import { focusKey } from "./focus/store.ts";
import { day, send, useResource, useViewState } from "./data.ts";
import { App, Resource } from "./parts.tsx";
import { telemetry } from "../telemetry/index.ts";
import { useTelemetry } from "../telemetry/react.ts";

type Device = { id: string; userAgent?: string | null; ipAddress?: string | null; createdAt: string; expiresAt: string };
import { PANES, PANE_IDS } from "./settingsPanes.ts";
export { PANE_IDS } from "./settingsPanes.ts";

export default function Settings() {
  const { pane: routed } = useParams();
  const navigate = useNavigate();
  const [stored, setStored] = useViewState("settings", "profile");
  const pane = routed && PANE_IDS.includes(routed) ? routed : stored;
  const choose = (next: string) => { setStored(next); navigate(`/settings/${next}`); };
  return (
    <App name="settings" title="System Settings">
      <SegmentedControl label="Section" value={pane} onChange={choose} options={PANES} />
      <div className="settings">
        {pane === "profile" ? <Profile /> : pane === "appearance" ? <Appearance /> : pane === "wallpaper" ? <Wallpapers /> : pane === "editor" ? <EditorSettings />
          : pane === "dock" ? <Dock /> : pane === "data" ? <Data /> : pane === "privacy" ? <Privacy /> : <Account />}
      </div>
    </App>
  );
}

/** Uploads a picture, shrinks it, stores it for this account, and says what happened. */
function useUpload(kind: ImageKind, owner: string, done?: () => void) {
  const [message, setMessage] = useState("");
  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      const stored = setImage(kind, owner, await shrinkImage(file, kind));
      setMessage(stored ? "Saved." : "This browser has no room to store that picture.");
      if (stored) done?.();
    } catch (error) { setMessage((error as Error).message); }
  };
  return { message, pick, setMessage };
}

function Profile() {
  const { user, owner, signIn, updateUser, sync, look, updateLook } = useShell();
  const avatar = useImage("avatar", owner);
  const upload = useUpload("avatar", owner);
  const file = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(user?.name ?? "");
  const [note, setNote] = useState("");
  if (!user) return <><p className="os-body">Sign in to see your profile.</p><Button variant="primary" onClick={signIn}>Sign in with Google</Button></>;
  const initials = (user.name || user.email || "?").split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
  const save = () => send<User>("/users/me", { name: name.trim() }, "PATCH").then((next) => { updateUser(next); setNote("Name saved to your account."); }, (error: Error) => setNote(`Not saved: ${error.message}`));
  return (
    <>
      <div className="profile-head">
        <div className="profile-avatar" aria-hidden="true">{avatar ? <img src={avatar} alt="" /> : <span>{initials}</span>}</div>
        <div>
          <strong>{user.name || "No name set"}</strong>
          <p className="app-muted">{user.email}</p>
          <p className="app-muted">Rating {user.rating ?? "not set"} · {user.role ?? "no role"}</p>
        </div>
      </div>
      <div className="os-row">
        <Button onClick={() => file.current?.click()}>{avatar ? "Change picture" : "Upload picture"}</Button>
        {avatar && <Button variant="quiet" onClick={() => { setImage("avatar", owner, null); upload.setMessage("Removed."); }}>Remove</Button>}
        <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { void upload.pick(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      <p className="app-muted" role="status">{upload.message || "Pictures stay in this browser. The account API only accepts a web address for an avatar."}</p>
      <TextField label="Display name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
      <div className="os-row"><Button variant="primary" disabled={!name.trim() || name.trim() === user.name} onClick={() => void save()}>Save name</Button><span className="app-muted" role="status">{note}</span></div>
      <Switch label="Open in full screen" checked={look.fullscreen} onChange={(fullscreen) => { updateLook({ fullscreen }); if (fullscreen) enterFullscreen(); else exitFullscreen(); }} />
      <p className="app-muted">When on, the app goes full screen on computers on your first click after opening it; browsers do not allow it before that. Press Esc to leave. Kept in this browser.</p>
      <p className="app-muted">{sync === "synced" ? "Theme, editor font size and language are kept on your account." : sync === "unavailable" ? "The server could not store preferences, so they are kept in this browser only." : ""}</p>
    </>
  );
}

function Appearance() {
  const { prefs, updatePrefs, look, updateLook } = useShell();
  return (
    <>
      <SegmentedControl label="Theme" value={look.theme} onChange={(theme) => updateLook({ theme })} options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
      <Switch label="Glass surfaces" checked={prefs.glass === "glass"} onChange={(on) => updatePrefs({ glass: on ? "glass" : "solid" })} />
      <Switch label="Desktop widget" checked={look.widget} onChange={(widget) => updateLook({ widget })} />
      <Switch label="System diagnostics panel" checked={look.diagnostics} onChange={(diagnostics) => updateLook({ diagnostics })} />
      <Switch label="24-hour clock" checked={prefs.clock24} onChange={(clock24) => updatePrefs({ clock24 })} />
      <p className="app-muted">Motion and contrast follow your system settings. The diagnostics panel needs a window wider than 1100 px.</p>
    </>
  );
}

function Wallpapers() {
  const { look, updateLook, owner } = useShell();
  const custom = useImage("wallpaper", owner);
  const file = useRef<HTMLInputElement>(null);
  const upload = useUpload("wallpaper", owner, () => updateLook({ wallpaper: "custom" }));
  return (
    <>
      <ul className="wall-grid" aria-label="Wallpapers">
        {SCENES.map((scene) => (
          <li key={scene.id}><button type="button" aria-pressed={look.wallpaper === scene.id} onClick={() => updateLook({ wallpaper: scene.id })}>
            <Wallpaper scene={scene.id} className="wall-preview" /><span>{scene.label}</span><small>{scene.tone}</small>
          </button></li>
        ))}
        {custom && (
          <li><button type="button" aria-pressed={look.wallpaper === "custom"} onClick={() => updateLook({ wallpaper: "custom" })}>
            <Wallpaper scene="custom" image={custom} className="wall-preview" /><span>Your picture</span><small>custom</small>
          </button></li>
        )}
      </ul>
      <div className="os-row">
        <Button onClick={() => file.current?.click()}>{custom ? "Replace your picture" : "Upload a picture"}</Button>
        {custom && <Button variant="quiet" onClick={() => { setImage("wallpaper", owner, null); if (look.wallpaper === "custom") updateLook({ wallpaper: "ridgeline" }); upload.setMessage("Removed."); }}>Remove it</Button>}
        <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { void upload.pick(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      <p className="app-muted" role="status">{upload.message || "Chosen per account. Uploads are resized and stay in this browser."}</p>
    </>
  );
}

function EditorSettings() {
  const { look, updateLook } = useShell();
  const editor = look.editor;
  const set = (patch: Partial<typeof editor>) => updateLook({ editor: patch });
  return (
    <>
      <label className="os-slider">Font size: {editor.fontSize}px<input type="range" min={FONT.min} max={FONT.max} value={editor.fontSize} onChange={(e) => set({ fontSize: Number(e.target.value) })} /></label>
      <SegmentedControl label="Default language" value={editor.language} onChange={(language) => set({ language })} options={[...LANGUAGES]} />
      <SegmentedControl label="Tab size" value={String(editor.tabSize)} onChange={(size) => set({ tabSize: Number(size) as 2 | 4 | 8 })} options={[{ value: "2", label: "2" }, { value: "4", label: "4" }, { value: "8", label: "8" }]} />
      <Switch label="Minimap" checked={editor.minimap} onChange={(minimap) => set({ minimap })} />
      <Switch label="Line numbers" checked={editor.lineNumbers} onChange={(lineNumbers) => set({ lineNumbers })} />
      <Switch label="Word wrap" checked={editor.wordWrap} onChange={(wordWrap) => set({ wordWrap })} />
      <Switch label="Breadcrumbs" checked={editor.breadcrumbs} onChange={(breadcrumbs) => set({ breadcrumbs })} />
      <Switch label="Sticky scroll" checked={editor.stickyScroll} onChange={(stickyScroll) => set({ stickyScroll })} />
      <p className="app-muted">The default language applies to problems you have not started. Python, JavaScript, C++, Java and C are graded on problems that provide the function in that language.</p>
    </>
  );
}

function Dock() {
  const { dock, updateDock, mobile, openDockSettings } = useShell();
  if (mobile) return <><Switch label="Hide automatically" checked={dock.autoHide} onChange={(autoHide) => updateDock({ autoHide })} /><Button onClick={openDockSettings}>More dock options</Button></>;
  return (
    <>
      <SegmentedControl label="Position" value={dock.side} onChange={(side) => updateDock({ side })} options={[{ value: "left", label: "Left" }, { value: "bottom", label: "Bottom" }, { value: "right", label: "Right" }]} />
      <label className="os-slider">Size<input type="range" min={SIZE.min} max={SIZE.max} step={2} value={dock.size} onChange={(e) => updateDock({ size: Number(e.target.value) })} /></label>
      <label className="os-slider">Magnification<input type="range" min={0} max={MAGNIFICATION_MAX} step={0.05} value={dock.magnification} onChange={(e) => updateDock({ magnification: Number(e.target.value) })} /></label>
      <Switch label="Hide automatically" checked={dock.autoHide} onChange={(autoHide) => updateDock({ autoHide })} />
    </>
  );
}

function Data() {
  const { owner } = useShell();
  const [message, setMessage] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [confirmingLocal, setConfirmingLocal] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const drafts = listDrafts(owner).length;
  function save() {
    const blob = new Blob([JSON.stringify({ notes: readItems("notes", owner), snippets: readItems("snippets", owner) }, null, 2)], { type: "application/json" });
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "interviewbit-notes-and-snippets.json" });
    link.click();
    URL.revokeObjectURL(link.href);
  }
  async function restore(chosen: File) {
    try {
      const data = JSON.parse(await chosen.text());
      const count = mergeItems("notes", owner, parseItems(JSON.stringify(data.notes ?? []))) + mergeItems("snippets", owner, parseItems(JSON.stringify(data.snippets ?? [])));
      setMessage(`Added or updated ${count} item${count === 1 ? "" : "s"}. Nothing newer was overwritten.`);
    } catch { setMessage("That file could not be read."); }
  }
  return (
    <>
      <p className="os-body">Notes, snippets and code drafts are stored unencrypted in this browser and are not synced.</p>
      <div className="os-row">
        <Button onClick={save}>Export notes and snippets</Button>
        <Button onClick={() => file.current?.click()}>Import</Button>
        <input ref={file} type="file" accept="application/json" hidden onChange={(e) => { const chosen = e.target.files?.[0]; if (chosen) void restore(chosen); e.target.value = ""; }} />
      </div>
      <h2>Code drafts</h2>
      <p className="app-muted">{drafts} stored for this account.</p>
      {confirming
        ? <div className="os-row"><Button variant="danger" onClick={() => { deleteDrafts(owner); setConfirming(false); setMessage("Drafts deleted."); }}>Delete {drafts} drafts for good</Button><Button onClick={() => setConfirming(false)}>Keep them</Button></div>
        : <Button variant="danger" disabled={!drafts} onClick={() => setConfirming(true)}>Delete code drafts</Button>}
      <h2>AI conversations and focus history</h2>
      <p className="app-muted">Assistant conversations (one per problem) and Deep Work sessions are kept in this browser too. Focus sessions already recorded on your account stay there.</p>
      {confirmingLocal
        ? <div className="os-row"><Button variant="danger" onClick={() => { clearThreads(owner); try { localStorage.removeItem(focusKey(owner)); } catch { /* storage unavailable */ } setConfirmingLocal(false); setMessage("Conversations and local focus history deleted."); }}>Delete them for good</Button><Button onClick={() => setConfirmingLocal(false)}>Keep them</Button></div>
        : <Button variant="danger" onClick={() => setConfirmingLocal(true)}>Delete AI conversations and focus history</Button>}
      <p className="app-muted" role="status">{message}</p>
    </>
  );
}

type Reminders = { emailContestReminders: boolean; emailStreakReminders: boolean; emailAnnouncements: boolean };

/** Saved on the account at once; the switches show what the server holds. */
function EmailReminders({ userId }: { userId: string }) {
  const saved = useResource(`reminders:${userId}`, () => api<Reminders>("/users/me/preferences"), 0);
  const [note, setNote] = useState("");
  const set = (change: Partial<Reminders>) => send("/users/me/preferences", change, "PATCH").then(() => { setNote("Saved."); saved.reload(); }, (error: Error) => setNote(`Not saved: ${error.message}`));
  return (
    <>
      <h2>Emails</h2>
      <Resource state={saved} label="email reminders">{(on) => (
        <>
          <Switch label="Contest starting soon" checked={on.emailContestReminders} onChange={(emailContestReminders) => void set({ emailContestReminders })} />
          <Switch label="Streak about to break" checked={on.emailStreakReminders} onChange={(emailStreakReminders) => void set({ emailStreakReminders })} />
          <Switch label="News and announcements" checked={on.emailAnnouncements} onChange={(emailAnnouncements) => void set({ emailAnnouncements })} />
        </>
      )}</Resource>
      <p className="app-muted" role="status">{note}</p>
    </>
  );
}

function Account() {
  const { user, signIn, signOut, sessionEnded } = useShell();
  const devices = useResource(user ? `devices:${user.id}` : null, () => api<Device[]>("/auth/sessions"));
  const [message, setMessage] = useState("");
  const [confirming, setConfirming] = useState(false);
  if (!user) return <><p className="os-body">You are signed out.</p><Button variant="primary" onClick={signIn}>Sign in with Google</Button></>;
  const revoke = (id: string) => send(`/auth/sessions/${id}`, undefined, "DELETE").then(() => { setMessage("Session ended."); devices.reload(); }, (e: Error) => setMessage(e.message));
  const revokeAll = () => send("/auth/sessions/revoke-all").then(sessionEnded, (e: Error) => setMessage(e.message));
  return (
    <>
      <dl className="monitor-rows">
        <div><dt>Name</dt><dd>{user.name ?? "Not set"}</dd></div>
        <div><dt>Email</dt><dd>{user.email ?? "Not set"}</dd></div>
        <div><dt>Role</dt><dd>{user.role ?? "Not set"}</dd></div>
      </dl>
      <Button onClick={signOut}>Sign out</Button>
      <EmailReminders userId={user.id} />
      <h2>Signed-in sessions</h2>
      <Resource state={devices} label="sessions">{(rows) => (
        <ul className="app-rows">{rows.map((row) => (
          <li key={row.id}><div><span>{row.userAgent || "Unknown browser"}</span><small>since {day(row.createdAt)}{row.ipAddress ? ` · ${row.ipAddress}` : ""}</small><Button variant="quiet" onClick={() => void revoke(row.id)}>End</Button></div></li>
        ))}</ul>
      )}</Resource>
      <p className="app-muted">The server does not say which of these is this browser.</p>
      {confirming
        ? <div className="os-row"><Button variant="danger" onClick={() => void revokeAll()}>Sign out on every device</Button><Button onClick={() => setConfirming(false)}>Cancel</Button></div>
        : <Button variant="danger" onClick={() => setConfirming(true)}>End all sessions</Button>}
      <p className="app-muted" role="status">{message}</p>
    </>
  );
}

/** What is measured, whether it is on, and how to turn it off. The choice is kept in this browser only. */
function Privacy() {
  const { consent, mode, summary } = useTelemetry();
  const [message, setMessage] = useState("");
  return (
    <section className="os-stack" aria-label="Privacy">
      <h2>Privacy</h2>
      <Switch label="Share anonymous usage and performance data" checked={consent.choice === "on"} onChange={(on) => { telemetry.setChoice(on ? "on" : "off"); setMessage(""); }} />
      <p className="app-muted" role="status">{summary}</p>
      <h3>What is measured</h3>
      <ul className="app-muted">
        <li>Which pages and apps are opened, and for how long.</li>
        <li>How fast pages load and respond, and which requests fail.</li>
        <li>Errors in the page, without anything you typed.</li>
        <li>A few product events, such as starting an interview.</li>
        <li>Your country, browser and screen size, in broad terms, and the site that sent you here.</li>
      </ul>
      <h3>What is never collected</h3>
      <ul className="app-muted">
        <li>Your IP address, source code, resume text, interview answers, search text or anything typed into a form.</li>
        <li>Full web addresses with their query strings, or anything said in a voice interview.</li>
      </ul>
      <p className="app-muted">The visitor id is a random number kept in this browser and replaced every 13 months. It is not made from anything about you. If you are signed in, the server can link activity to your account for support.</p>
      <div className="os-row">
        <Button disabled={mode === "off"} onClick={() => { telemetry.resetIdentity(); setMessage("Anonymous id forgotten. A new one is made if measuring continues."); }}>Forget my anonymous id</Button>
        {message && <span role="status" className="app-muted">{message}</span>}
      </div>
    </section>
  );
}
