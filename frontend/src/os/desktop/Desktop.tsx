import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { Button, ContextMenu, Kbd, SCENE_IDS, SCENES, Wallpaper, type MenuEntry } from "../../ui";
import { BootScreen } from "../boot/BootScreen.tsx";
import { bootKind, type BootKind } from "../boot/bootKind.ts";
import { MenuBar, type MenuGroup } from "../menubar/MenuBar.tsx";
import { Tour } from "../guide/Tour.tsx";
import { Spotlight } from "../guide/Spotlight.tsx";
import { markTourSeen, shouldAutoTour, tourSeen } from "../guide/firstRun.ts";
import { TelemetryNotice } from "../../telemetry/Notice.tsx";
import { observeWindows, startTelemetry } from "../../telemetry/index.ts";
import { fileItems, launcherItems, viewItems, windowItems, workspaceItems } from "../menubar/menus.ts";
import { loadPreferences, savePreferences, type Preferences } from "../session/preferences.ts";
import { signInUrl, signOut } from "../session/session.ts";
import { useSession } from "../session/useSession.ts";
import { deleteDrafts, unsubmittedDrafts } from "../drafts/store.ts";
import { DraftOwner, useDraftGuard } from "../drafts/useDraft.ts";
import type { Size, Snap } from "../wm/geometry.ts";
import { ManagedWindow } from "../wm/ManagedWindow.tsx";
import { MissionControl } from "../wm/MissionControl.tsx";
import { focused, MAX_WORKSPACES, type Action } from "../wm/state.ts";
import { useWindowManager } from "../wm/useWindowManager.ts";
import { AppContent, prefetchCommonApps } from "./AppContent.tsx";
import { APPS, appForPath, canOpen, DESKTOP_PATH, visibleApps } from "./apps.ts";
import { Dialog } from "./Dialog.tsx";
import { ShellContext, type Shell } from "../../apps/context.ts";
import { forget } from "../../apps/data.ts";
import { DockArea } from "../dock/DockArea.tsx";
import { Palette } from "../palette/Palette.tsx";
import { useDockSettings } from "../dock/settings.ts";
import { DiagnosticsPanel } from "../diagnostics/DiagnosticsPanel.tsx";
import { useImage } from "../look/images.ts";
import { resolveTheme, useLook } from "../look/look.ts";
import { useFullscreenOnOpen } from "../look/fullscreen.ts";
import { useServerPrefs } from "../look/sync.ts";
import { WallpaperWidget } from "../look/WallpaperWidget.tsx";
import { PANE_IDS } from "../../apps/settingsPanes.ts";
import { useActivity } from "../activity/bus.ts";
import type { Host } from "../commands/host.ts";
import { matchShortcut, OTHER_SHORTCUTS, SHORTCUTS } from "../commands/shortcuts.ts";
import { sysinfo } from "../commands/sysinfo.ts";
import { appStorageBytes } from "../diagnostics/readings.ts";
import { CONTROL_ID } from "../control/ControlCenter.tsx";
import { api } from "../../api.ts";
import { NOTIFICATIONS_ID } from "../notify/NotificationCenter.tsx";
import { pushNote } from "../notify/store.ts";
import { Toasts } from "../notify/Toasts.tsx";
import "./desktop.css";

const BOOTED = "ibos.booted";
const dark = window.matchMedia("(prefers-color-scheme: dark)");
const subscribeDark = (notify: () => void) => { dark.addEventListener("change", notify); return () => dark.removeEventListener("change", notify); };
const APP_IDS = APPS.map((app) => app.id);

function initialBoot(visited: boolean): BootKind {
  let bootedThisTab = false;
  try { bootedThisTab = sessionStorage.getItem(BOOTED) === "1"; } catch { /* storage blocked */ }
  return bootKind({ visited, bootedThisTab, reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches });
}

const phone = window.matchMedia("(max-width: 640px), (pointer: coarse) and (max-height: 500px)");
const subscribePhone = (notify: () => void) => {
  phone.addEventListener("change", notify);
  return () => phone.removeEventListener("change", notify);
};

const SNAPS: Array<[Snap, string]> = [["left", "left half"], ["right", "right half"], ["tl", "top left"], ["tr", "top right"], ["bl", "bottom left"], ["br", "bottom right"]];

export function Desktop() {
  const { session, setSession, reload } = useSession();
  const [prefs, setPrefs] = useState(loadPreferences);
  const [boot, setBoot] = useState<{ kind: BootKind; run: number } | null>(() => ({ kind: initialBoot(prefs.visited), run: 0 }));
  const firstVisit = useRef(!prefs.visited);
  const [spotlight, setSpotlight] = useState(true);
  const [context, setContext] = useState<{ x: number; y: number } | null>(null);
  const [dialog, setDialog] = useState<"about" | "help" | "tour" | null>(null);
  const [discarding, setDiscarding] = useState<string[] | null>(null);
  const [notice, setNotice] = useState("");
  const [expired, setExpired] = useState(false);
  const wasSignedIn = useRef(prefs.signedInBefore);
  const navigate = useNavigate();
  const [oppeFeatured, setOppeFeatured] = useState(false);
  useEffect(() => { let live = true; const refresh = () => { void api<boolean>("/oppe/nav-feature").then((value) => { if (live) setOppeFeatured(value); }).catch(() => {}); }; refresh(); const timer = window.setInterval(refresh, 15_000); return () => { live = false; window.clearInterval(timer); }; }, []);
  const location = useLocation();
  const navigationType = useNavigationType();
  const { pathname } = location;

  // Whose layout and page state this is. An expired session keeps it, so unsaved work is not thrown away.
  const [owner, setOwner] = useState<string | null>(null);
  if (session.status === "signedIn" && owner !== session.user.id) setOwner(session.user.id);
  else if (session.status === "signedOut" && owner === null) setOwner("guest");
  const user = session.status === "signedIn" ? session.user : null;
  const draftsAtRisk = useDraftGuard();

  const { state, loaded, dispatch, get: windowsNow } = useWindowManager(owner);
  const mobile = useSyncExternalStore(subscribePhone, () => phone.matches);
  const [overview, setOverview] = useState(false);
  const [dock, updateDock] = useDockSettings(owner, APP_IDS);
  const [look, updateLook, lookStored] = useLook(owner, SCENE_IDS);
  useFullscreenOnOpen(owner !== null && look.fullscreen);
  const sync = useServerPrefs(user, look, lookStored, updateLook);
  const customWallpaper = useImage("wallpaper", owner ?? "guest");
  const systemDark = useSyncExternalStore(subscribeDark, () => dark.matches);
  const theme = resolveTheme(look.theme, systemDark);
  const [dockSettingsOpen, setDockSettingsOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const activity = useActivity();
  const dockSide = mobile ? "bottom" : dock.side;
  // Focus mode tucks the dock away on larger screens; on a phone there is no hover to bring it back, so it stays.
  const dockAutoHide = dock.autoHide || (prefs.focusMode && !mobile);
  const snapPreview = useRef<HTMLDivElement>(null);
  const wantsFocus = useRef(false);
  const [bounds, setBounds] = useState<Size | null>(null);
  const measure = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const read = () => setBounds((old) => (old?.w === node.clientWidth && old.h === node.clientHeight ? old : { w: node.clientWidth, h: node.clientHeight }));
    read();
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const current = focused(state);
  const app = APPS.find((entry) => entry.id === current?.appId);
  // Measuring starts after first paint and is off entirely if the person has turned it off. It can never break the desktop.
  useEffect(() => startTelemetry(), []);
  useEffect(() => prefetchCommonApps(), []);
  useEffect(() => observeWindows(state.windows, current?.path), [state.windows]);
  const workspace = state.workspaces.find((ws) => ws.id === state.active)!;

  // The address bar follows the focused window. These replacements are marked so they are not read back as navigation.
  const path = useRef(pathname);
  path.current = pathname;
  const act = useCallback((action: Action) => {
    const next = focused(dispatch(action))?.path ?? DESKTOP_PATH;
    if (next !== path.current) {
      path.current = next;
      navigate(next, { replace: true, state: { wm: true } });
    }
  }, [dispatch, navigate]);
  /** For actions taken away from the window itself: move keyboard focus to the result. */
  const actAndFocus = useCallback((action: Action) => { wantsFocus.current = true; act(action); }, [act]);

  // The other direction: links, typed addresses and history open or focus the app that owns the path.
  const ready = loaded && bounds !== null;
  useEffect(() => {
    if (!ready || (navigationType !== "POP" && location.state?.wm)) return;
    if (pathname === DESKTOP_PATH) return void dispatch({ type: "minimizeAll" });
    const target = appForPath(pathname);
    if (!target) return void navigate("/", { replace: true });
    dispatch({ type: "open", appId: target.id, path: pathname, bounds: bounds! });
  }, [location.key, ready]);

  useEffect(() => {
    if (!wantsFocus.current || overview) return;
    wantsFocus.current = false;
    const target = current ? document.querySelector<HTMLElement>(`[data-window="${current.id}"] .os-titlebar`) : document.querySelector<HTMLElement>(".os-stage");
    target?.focus({ preventScroll: true });
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // AltGr arrives as Ctrl+Alt on many keyboards and types characters, so leave it alone.
      const blocked = !!boot || !!dialog || !!discarding || dockSettingsOpen || shortcutsOpen;
      const shortcut = matchShortcut(event);
      // Ctrl or Cmd with K opens search from anywhere, including the code editor
      if (shortcut?.id === "palette" && !blocked && !overview) {
        event.preventDefault();
        event.stopPropagation();
        return setSearching(true);
      }
      if (searching) return;
      if (shortcut && shortcut.id !== "palette" && shortcut.id !== "overview" && !blocked && !overview) {
        event.preventDefault();
        event.stopPropagation();
        if (shortcut.id === "terminal") return host.focusedApp() === "terminal" ? host.minimizeFocused() : host.openApp("terminal");
        if (shortcut.id === "notifications") return host.openNotifications();
        if (shortcut.id === "control") return host.openControlCenter();
        if (shortcut.id === "focus") return host.setFocusMode(!prefs.focusMode);
        if (shortcut.id === "shortcuts") return host.openShortcuts();
        return;
      }
      if (!event.ctrlKey || !event.altKey || event.metaKey || event.getModifierState("AltGraph") || blocked) return;
      const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
      const appForKey = event.shiftKey && !overview ? APPS.find((entry) => String(entry.key) === digit) : undefined;
      const target = digit ? state.workspaces[Number(digit) - 1] : undefined;
      if (event.shiftKey) { if (!appForKey) return; openApp(appForKey.id); }
      else if (event.code === "ArrowUp") setOverview((open) => !open);
      else if (overview) return;
      else if (event.code === "ArrowLeft") actAndFocus({ type: "cycle", by: -1 });
      else if (event.code === "ArrowRight") actAndFocus({ type: "cycle", by: 1 });
      else if (target) actAndFocus({ type: "switch", workspaceId: target.id });
      else if (event.code === "ArrowDown" && current) actAndFocus({ type: "minimize", id: current.id });
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const update = useCallback((patch: Partial<Preferences>) => setPrefs((current) => ({ ...current, ...patch })), []);
  useEffect(() => savePreferences(prefs), [prefs]);

  // "Expired" means this device was signed in and now is not, without the user signing out.
  useEffect(() => {
    if (session.status === "signedIn") {
      wasSignedIn.current = true;
      setExpired(false);
      update({ signedInBefore: true });
    } else if (session.status === "signedOut" && wasSignedIn.current) {
      wasSignedIn.current = false;
      setExpired(true);
      update({ signedInBefore: false });
    }
  }, [session, update]);

  const finishBoot = useCallback(() => {
    try { sessionStorage.setItem(BOOTED, "1"); } catch { /* storage blocked */ }
    update({ visited: true });
    setBoot(null);
  }, [update]);

  const closeContext = useCallback(() => setContext(null), []);
  useEffect(() => { setContext(null); setNotice(""); }, [pathname]);
  useEffect(() => { document.title = app ? `${app.label} — InterviewBit OS` : "InterviewBit OS"; }, [app]);

  const requestSignOut = () => {
    const work = owner && owner !== "guest" ? unsubmittedDrafts(owner) : [];
    if (work.length) setDiscarding(work);
    else void leave(false);
  };

  /** The server session is gone: drop what was fetched with it. */
  const signedOutHere = () => {
    wasSignedIn.current = false;
    update({ signedInBefore: false });
    forget("");
    setOwner("guest");
    setSession({ status: "signedOut" });
  };

  async function leave(removeDrafts: boolean) {
    setNotice("");
    try {
      await signOut();
      // only after the sign-out succeeded
      if (removeDrafts && owner) deleteDrafts(owner);
      signedOutHere();
    } catch {
      setNotice("Sign out did not complete. Check your connection and try again.");
    }
  }

  const signIn = () => window.location.assign(signInUrl());
  // where each app was, so closing and reopening its window returns there
  const lastPaths = useRef(new Map<string, string>());
  for (const win of state.windows) lastPaths.current.set(`${owner}:${win.appId}`, win.path);

  const apps = useMemo(() => visibleApps(user), [user?.role]);
  const openApp = (id: string) => {
    const target = APPS.find((entry) => entry.id === id)!;
    if (!canOpen(target, user)) return;
    const existing = state.windows.find((win) => win.appId === id);
    if (existing) actAndFocus({ type: "focus", id: existing.id });
    else { wantsFocus.current = true; navigate(lastPaths.current.get(`${owner}:${id}`) ?? target.path); }
  };
  const showDesktop = () => actAndFocus({ type: "minimizeAll" });
  const toggleFullscreen = () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => setNotice("Full screen is not available here."));

  const notify = useCallback((input: Parameters<Shell["notify"]>[0]) => void pushNote(owner ?? "guest", input, prefs.focusMode), [owner, prefs.focusMode]);
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  // The browser's own connection events, reported once each when they change.
  useEffect(() => {
    const offline = () => notifyRef.current({ title: "You are offline", body: "Your drafts, notes and snippets stay in this browser. Running code and loading data need a connection.", level: "warning", category: "system" });
    const online = () => notifyRef.current({ title: "Back online", level: "success", category: "system" });
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    return () => { window.removeEventListener("offline", offline); window.removeEventListener("online", online); };
  }, []);
  useEffect(() => { if (expired) notifyRef.current({ title: "Your session ended", body: "Sign in again to reach your account's data. Drafts on this device are kept.", level: "warning", category: "system" }); }, [expired]);

  const togglePopover = (id: string) => { const el = document.getElementById(id) as (HTMLElement & { togglePopover?: () => void }) | null; el?.togglePopover?.(); };
  const frontWindow = () => focused(windowsNow());
  const host: Host = {
    apps,
    running: () => { const now = windowsNow(); const front = focused(now); return now.windows.map((w) => ({ appId: w.appId, workspace: w.workspaceId, focused: w.id === front?.id, minimized: w.minimized })); },
    focusedApp: () => frontWindow()?.appId ?? null,
    openApp: (id, path) => { if (path) { wantsFocus.current = true; navigate(path); } else openApp(id); },
    closeApp: (id) => { const ids = windowsNow().windows.filter((w) => w.appId === id).map((w) => w.id); for (const wid of ids) actAndFocus({ type: "close", id: wid }); return ids.length; },
    closeAll: () => { const ids = windowsNow().windows.map((w) => w.id); for (const wid of ids) act({ type: "close", id: wid }); return ids.length; },
    focusedWindow: () => { const w = frontWindow(); return w ? { id: w.id, appId: w.appId, path: w.path, maximized: w.mode === "maximized", workspace: w.workspaceId } : null; },
    minimizeFocused: () => { const w = frontWindow(); if (w) actAndFocus({ type: "minimize", id: w.id }); },
    toggleMaximizeFocused: () => { const w = frontWindow(); if (w) actAndFocus({ type: "toggleMaximize", id: w.id }); },
    moveFocused: (workspaceId) => { const w = frontWindow(); if (w) actAndFocus({ type: "move", id: w.id, workspaceId }); },
    showDesktop,
    openDockSettings: () => setDockSettingsOpen(true),
    go: (path) => { wantsFocus.current = true; navigate(path); },
    theme: () => look.theme,
    setTheme: (t) => updateLook({ theme: t }),
    wallpapers: SCENES,
    wallpaper: () => look.wallpaper,
    setWallpaper: (id) => updateLook({ wallpaper: id }),
    workspaces: () => { const now = windowsNow(); return now.workspaces.map((ws) => ({ id: ws.id, name: ws.name, active: ws.id === now.active, windows: now.windows.filter((w) => w.workspaceId === ws.id).length })); },
    switchWorkspace: (workspaceId) => actAndFocus({ type: "switch", workspaceId }),
    newWorkspace: () => { if (windowsNow().workspaces.length >= MAX_WORKSPACES) return false; actAndFocus({ type: "addWorkspace" }); return true; },
    removeWorkspace: (workspaceId) => { if (windowsNow().workspaces.length < 2) return false; actAndFocus({ type: "removeWorkspace", workspaceId }); return true; },
    renameWorkspace: (workspaceId, name) => actAndFocus({ type: "rename", workspaceId, name }),
    missionControl: () => setOverview(true),
    settingsPanes: PANE_IDS,
    openSettings: (pane) => { wantsFocus.current = true; navigate(pane ? `/settings/${pane}` : "/settings"); },
    focusMode: () => prefs.focusMode,
    setFocusMode: (focusMode) => update({ focusMode }),
    openNotifications: () => togglePopover(NOTIFICATIONS_ID),
    openControlCenter: () => togglePopover(CONTROL_ID),
    openShortcuts: () => setShortcutsOpen(true),
    sysinfo: () => sysinfo({ windows: windowsNow(), appLabel: (id) => APPS.find((a) => a.id === id)?.label ?? id, theme: `${look.theme}${look.theme === "system" ? ` (${theme})` : ""}`, wallpaper: look.wallpaper, focusMode: prefs.focusMode, signedIn: !!user, activity, online: navigator.onLine, viewport: `${innerWidth} × ${innerHeight}`, appBytes: appStorageBytes(localStorage) }),
  };

  const shell: Shell = {
    owner: owner ?? "guest", session, user, mobile, prefs, updatePrefs: update, dock, updateDock, windows: state, host, notify,
    theme, look, updateLook, sync, updateUser: (patch) => { if (session.status === "signedIn") setSession({ status: "signedIn", user: { ...session.user, ...patch } }); },
    openDockSettings: () => setDockSettingsOpen(true), signIn, signOut: requestSignOut, sessionEnded: signedOutHere,
  };

  const appearance: MenuEntry[] = [
    { label: prefs.glass === "glass" ? "Use solid surfaces" : "Use glass surfaces", icon: "maximize", onSelect: () => update({ glass: prefs.glass === "glass" ? "solid" : "glass" }) },
    { label: theme === "dark" ? "Use light theme" : "Use dark theme", icon: "monitor", onSelect: () => updateLook({ theme: theme === "dark" ? "light" : "dark" }) },
    { label: "Wallpapers…", onSelect: () => { wantsFocus.current = true; navigate("/settings/wallpaper"); } },
    { label: look.diagnostics ? "Hide system diagnostics" : "Show system diagnostics", onSelect: () => updateLook({ diagnostics: !look.diagnostics }) },
  ];

  const system: MenuGroup = {
    label: "InterviewBit OS",
    items: [
      { label: "About InterviewBit OS", onSelect: () => setDialog("about") },
      { label: "Replay startup", onSelect: () => setBoot({ kind: "first", run: Date.now() }) },
      { type: "separator" },
      session.status === "signedIn" ? { label: "Sign out", onSelect: requestSignOut } : { label: "Sign in with Google", onSelect: signIn },
    ],
  };
  const groups: MenuGroup[] = [
    { label: "File", items: fileItems({ apps, current, act: actAndFocus, openApp }) },
    { label: "Edit", items: [{ label: "Copy page link", onSelect: () => void navigator.clipboard?.writeText(window.location.href).then(() => setNotice("Link copied."), () => setNotice("The browser blocked copying.")) }] },
    { label: "View", items: viewItems({ appearance, dockAutoHide: dock.autoHide, setDockAutoHide: (autoHide) => updateDock({ autoHide }), openDockSettings: () => setDockSettingsOpen(true), clock24: prefs.clock24, setClock24: (clock24) => update({ clock24 }), canFullscreen: document.fullscreenEnabled, toggleFullscreen }) },
    { label: "Window", items: windowItems({ apps, state, current, mobile, snaps: SNAPS, openApp, act: actAndFocus, showDesktop }) },
    { label: "Workspace", items: workspaceItems({ state, current, openOverview: () => setOverview(true), act: actAndFocus }) },
    { label: "Help", items: [
      { label: "Site tour", icon: "overview", onSelect: () => setDialog("tour") },
      { label: "Using the desktop", onSelect: () => setDialog("help") },
    ] },
  ];

  const status = session.status === "signedIn" ? session.user.name || session.user.email || "Signed in"
    : session.status === "unavailable" ? "Service unreachable"
    : session.status === "blocked" ? "Account unavailable"
    : "Signed out";

  const openContext = (event: MouseEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return; // keep the native menu inside apps
    event.preventDefault();
    // Keyboard-invoked context menus report no pointer position.
    setContext(event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : { x: 24, y: 64 });
  };

  let banner: ReactNode = null;
  if (session.status === "unavailable") banner = <>We couldn't reach the service, so your session is unknown.<Button onClick={() => void reload()}>Try again</Button></>;
  else if (session.status === "blocked") banner = <>This account is unavailable.<Button onClick={requestSignOut}>Sign out</Button></>;
  else if (draftsAtRisk) banner = <>This browser can't store drafts. Your code will be lost if you reload or close the tab.</>;
  else if (expired) banner = <>Your session ended.<Button variant="primary" onClick={signIn}>Sign in again</Button><Button variant="quiet" onClick={() => setExpired(false)}>Dismiss</Button></>;
  else if (notice) banner = <>{notice}<Button variant="quiet" onClick={() => setNotice("")}>Dismiss</Button></>;

  return (
    <ShellContext value={shell}>
    <div className="os os-desktop" data-glass={prefs.glass} data-theme={theme} data-focus={prefs.focusMode || undefined}>
      <Wallpaper scene={look.wallpaper} image={customWallpaper} />
      {session.status !== "loading" && (
        <div className="os-shell" inert={boot !== null}>
          <MenuBar system={system} groups={groups} appName={app?.label ?? "Desktop"} status={status} hour24={prefs.clock24} onSignIn={session.status === "signedOut" ? signIn : undefined} workspace={workspace.name} onOverview={() => setOverview(true)} onSearch={() => setSearching(true)} focusMode={prefs.focusMode} onExitFocus={() => update({ focusMode: false })} oppeFeatured={oppeFeatured} onOpenOppe={() => navigate("/oppe")} />
          <div className="os-work" data-side={dockSide} data-autohide={dockAutoHide || undefined}>
          <div className="os-stage" tabIndex={current ? -1 : 0} aria-label="Desktop" onContextMenu={openContext}>
            {banner && <div className="os-surface os-banner" data-level="3" role="status">{banner}</div>}
            {!current && <p className="os-caption os-desktop-hint">Open an app from the dock. Right-click for desktop options.</p>}
            {look.widget && !prefs.focusMode && <WallpaperWidget />}
            {look.diagnostics && !prefs.focusMode && <DiagnosticsPanel />}
            <div className="os-wm" ref={measure}>
              <div ref={snapPreview} className="os-snap-preview" hidden />
              {loaded && bounds && state.windows.map((win) => {
                const entry = APPS.find((item) => item.id === win.appId)!;
                return (
                  <ManagedWindow key={`${owner}:${win.id}`} win={win} title={entry.label} icon={entry.icon} bounds={bounds} mobile={mobile} preview={snapPreview}
                    focused={win.id === current?.id} away={win.workspaceId !== state.active} act={act} onDismiss={(type) => actAndFocus({ type, id: win.id })}>
                    <DraftOwner value={owner ?? "guest"}><AppContent path={win.path} /></DraftOwner>
                  </ManagedWindow>
                );
              })}
            </div>
          </div>
          <DockArea settings={{ ...dock, autoHide: dockAutoHide }} update={updateDock} side={dockSide} state={state} focused={current} mobile={mobile}
            openApp={openApp} act={actAndFocus} openOverview={() => setOverview(true)} openSearch={() => setSearching(true)} settingsOpen={dockSettingsOpen} setSettingsOpen={setDockSettingsOpen} />
          </div>
          {bounds && <MissionControl open={overview} state={state} bounds={bounds} mobile={mobile} act={act} onClose={() => setOverview(false)}
            onPick={(action) => { setOverview(false); actAndFocus(action); }} />}
          <ContextMenu label="Desktop" at={context} onClose={closeContext} items={[...launcherItems(apps, { currentId: app?.id, open: openApp }), { type: "separator" }, { label: "Mission Control", icon: "overview", onSelect: () => setOverview(true) }, { label: "New workspace", disabled: state.workspaces.length >= MAX_WORKSPACES, onSelect: () => actAndFocus({ type: "addWorkspace" }) }, ...appearance]} />
          <Palette open={searching} onClose={() => setSearching(false)} />
          <Toasts />
          <Dialog title="You have unsubmitted code" open={discarding !== null} onClose={() => setDiscarding(null)}
            actions={<div className="os-row">
              <Button variant="primary" autoFocus onClick={() => setDiscarding(null)}>Keep working</Button>
              <Button onClick={() => { setDiscarding(null); void leave(false); }}>Sign out, keep drafts</Button>
              <Button variant="danger" onClick={() => { setDiscarding(null); void leave(true); }}>Delete drafts and sign out</Button>
            </div>}>
            <p className="os-body">Drafts in {discarding && (discarding.length > 3 ? `${discarding.slice(0, 3).join(", ")} and ${discarding.length - 3} more` : discarding.join(", "))} are stored in this browser only. Keep them to continue after signing in again, or delete them if this is a shared computer.</p>
          </Dialog>
          <Dialog title="InterviewBit OS" open={dialog === "about"} onClose={() => setDialog(null)}>
            <p className="os-body">A desktop for interview practice, with windows and workspaces.</p>
          </Dialog>
          <Dialog title="Keyboard shortcuts" open={shortcutsOpen} onClose={() => setShortcutsOpen(false)}>
            <dl className="os-shortcuts">
              {[...SHORTCUTS.map((s) => ({ keys: s.keys, label: s.label })), ...OTHER_SHORTCUTS].map((s) => (
                <div key={s.label}><dt>{s.label}</dt><dd>{s.keys.map((k) => <Kbd key={k}>{k}</Kbd>)}</dd></div>
              ))}
            </dl>
            <p className="os-small">⌘ works in place of Ctrl on a Mac.</p>
          </Dialog>
          <TelemetryNotice hidden={boot !== null} openPrivacy={() => host.openApp("settings", "/settings/privacy")} />
          {spotlight && boot === null && shouldAutoTour(firstVisit.current, tourSeen()) && <Spotlight onDone={() => { markTourSeen(); setSpotlight(false); }} />}
          <Tour open={dialog === "tour"} onClose={() => setDialog(null)} openApp={openApp} />
          <Dialog title="Using the desktop" open={dialog === "help"} onClose={() => setDialog(null)}>
            <p className="os-body">Drag a title bar to move a window. Drop it on a side to fill half, in a corner for a quarter, or at the top to maximize.</p>
            <p className="os-body">With a title bar focused: arrows move, Shift and arrows resize, Enter maximizes.</p>
            <p className="os-body"><Kbd>Ctrl</Kbd> <Kbd>Alt</Kbd> with <Kbd>←</Kbd> <Kbd>→</Kbd> or <Kbd>1</Kbd>–<Kbd>9</Kbd> switches workspace, <Kbd>↑</Kbd> opens Mission Control, <Kbd>↓</Kbd> minimizes. Add <Kbd>Shift</Kbd> to <Kbd>1</Kbd>–<Kbd>9</Kbd> to open an app. <Kbd>Ctrl</Kbd> or <Kbd>⌘</Kbd> with <Kbd>K</Kbd> searches apps, problems, notes and snippets.</p>
            <p className="os-body">Drag dock icons to reorder them. Right-click or touch and hold one for more.</p>
          </Dialog>
        </div>
      )}
      {boot && <BootScreen key={boot.run} kind={boot.kind} ready={session.status !== "loading"} onDone={finishBoot} />}
    </div>
    </ShellContext>
  );
}
