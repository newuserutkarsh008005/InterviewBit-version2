import { Component, lazy, memo, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import Dashboard from "../../apps/Dashboard.tsx";
import { Button, EmptyState, Loading } from "../../ui";

/*
 * Every app except the home screen is fetched the first time it is opened, so the desktop appears after one small download instead of all of them.
 * The ones people reach for first are fetched quietly once the page is idle, so opening them is still instant in practice.
 */
const Analytics = lazy(() => import("../../apps/Analytics.tsx"));
const Explorer = lazy(() => import("../../apps/Explorer.tsx"));
const Graph = lazy(() => import("../../apps/Graph.tsx"));
const Practice = lazy(() => import("../../apps/Practice.tsx"));
const Oppe = lazy(() => import("../../apps/oppe/Oppe.tsx"));
const StressLab = lazy(() => import("../../apps/StressLab.tsx"));
const CompanyLab = lazy(() => import("../../apps/CompanyLab.tsx"));
const SkillDNA = lazy(() => import("../../apps/SkillDNA.tsx"));
const Twin = lazy(() => import("../../apps/Twin.tsx"));
const VoiceInterview = lazy(() => import("../../apps/VoiceInterview.tsx"));
const DeepWork = lazy(() => import("../../apps/DeepWork.tsx"));
const Visualizer = lazy(() => import("../../apps/Visualizer.tsx"));
const Achievements = lazy(() => import("../../apps/Achievements.tsx"));
const Roadmaps = lazy(() => import("../../apps/roadmaps/Roadmaps.tsx"));
const Player = lazy(() => import("../../apps/Player.tsx"));
const Reader = lazy(() => import("../../apps/Reader.tsx"));
const Monitor = lazy(() => import("../../apps/Monitor.tsx"));
const Terminal = lazy(() => import("../../apps/Terminal.tsx"));
const Constellation = lazy(() => import("../../apps/Constellation.tsx"));
const Settings = lazy(() => import("../../apps/Settings.tsx"));
const Studio = lazy(() => import("../../apps/Studio.tsx"));
const Notebook = lazy(() => import("../../apps/Collection.tsx").then((m) => ({ default: m.Notebook })));
const Snippets = lazy(() => import("../../apps/Collection.tsx").then((m) => ({ default: m.Snippets })));
const InterviewApp = lazy(() => import("../../apps/Interview.tsx"));

/** Loaded only when someone opens it, so the charts library stays out of everyone else's download. */
const Leaderboard = lazy(() => import("../../apps/Leaderboard.tsx"));
const Contest = lazy(() => import("../../apps/Contest.tsx"));
const AdminConsole = lazy(() => import("../../apps/admin/AdminConsole.tsx"));

/** Starts fetching the common apps when the browser is idle. Failures are ignored: opening the app later just tries again. */
export function prefetchCommonApps(): () => void {
  const fetchAll = () => { for (const load of [() => import("../../apps/Explorer.tsx"), () => import("../../apps/Studio.tsx"), () => import("../../apps/Analytics.tsx"), () => import("../../apps/Interview.tsx")]) void load().catch(() => {}); };
  const idle = typeof requestIdleCallback === "function" ? requestIdleCallback(fetchAll, { timeout: 5000 }) : (setTimeout(fetchAll, 2500) as unknown as number);
  return () => { if (typeof cancelIdleCallback === "function") cancelIdleCallback(idle); else clearTimeout(idle); };
}

/** One app failing must not take down the desktop and every other window's state. */
class AppBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <EmptyState tone="error" icon="alert" title="This app stopped working" description="Your other windows are unaffected." action={<Button onClick={() => this.setState({ failed: false })}>Reload app</Button>} />;
  }
}

/** Each window renders the app's routes at its own path, independent of the address bar. */
export const AppContent = memo(function AppContent({ path }: { path: string }) {
  return (
    <AppBoundary>
      <Suspense fallback={<Loading label="Opening app" />}>
      <Routes location={path}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/questions" element={<Explorer />} />
        <Route path="/questions/by/:kind/:slug" element={<Explorer />} />
        <Route path="/questions/:slug" element={<Studio />} />
        <Route path="/studio" element={<Studio />} />
        <Route path="/studio/:slug" element={<Studio />} />
        <Route path="/interview" element={<InterviewApp />} />
        <Route path="/interviews/:id" element={<InterviewApp />} />
        <Route path="/reports" element={<Analytics />} />
        <Route path="/graph" element={<Graph />} />
        <Route path="/notebook" element={<Notebook />} />
        <Route path="/notebook/:id" element={<Notebook />} />
        <Route path="/snippets" element={<Snippets />} />
        <Route path="/snippets/:id" element={<Snippets />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/settings/:pane" element={<Settings />} />
        <Route path="/company" element={<CompanyLab />} />
        <Route path="/company/:slug" element={<CompanyLab />} />
        <Route path="/leaderboard" element={<Suspense fallback={<Loading label="Loading Leaderboard" />}><Leaderboard /></Suspense>} />
        <Route path="/contest" element={<Contest />} />
        <Route path="/oppe" element={<Oppe />} />
        <Route path="/adaptive" element={<Practice />} />
        <Route path="/adaptive/new/:topic" element={<Practice />} />
        <Route path="/adaptive/session/:id" element={<Practice />} />
        <Route path="/stress" element={<StressLab />} />
        <Route path="/skills" element={<SkillDNA />} />
        <Route path="/twin" element={<Twin />} />
        <Route path="/voice" element={<VoiceInterview />} />
        <Route path="/admin" element={<AdminConsole />} />
        <Route path="/admin/:section" element={<AdminConsole />} />
        <Route path="/admin/:section/:sub" element={<AdminConsole />} />
        <Route path="/focus" element={<DeepWork />} />
        <Route path="/focus/:slug" element={<DeepWork />} />
        <Route path="/visualizer" element={<Visualizer />} />
        <Route path="/visualizer/:id" element={<Visualizer />} />
        <Route path="/terminal" element={<Terminal />} />
        <Route path="/constellation" element={<Constellation />} />
        <Route path="/constellation/:id" element={<Constellation />} />
        <Route path="/achievements" element={<Achievements />} />
        <Route path="/roadmaps" element={<Roadmaps />} />
        <Route path="/roadmaps/:slug" element={<Roadmaps />} />
        <Route path="/roadmaps/:slug/:stage" element={<Roadmaps />} />
        <Route path="/player" element={<Player />} />
        <Route path="/player/playlist/:list" element={<Player />} />
        <Route path="/player/:id" element={<Player />} />
        <Route path="/reader" element={<Reader />} />
        <Route path="/reader/:id" element={<Reader />} />
        <Route path="/monitor" element={<Monitor />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
    </AppBoundary>
  );
});
