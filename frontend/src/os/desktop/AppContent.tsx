import { Component, lazy, memo, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import Analytics from "../../apps/Analytics.tsx";
import { Notebook, Snippets } from "../../apps/Collection.tsx";
import Dashboard from "../../apps/Dashboard.tsx";
import Explorer from "../../apps/Explorer.tsx";
import Graph from "../../apps/Graph.tsx";
import { Contest } from "../../apps/Labs.tsx";
import Practice from "../../apps/Practice.tsx";
import StressLab from "../../apps/StressLab.tsx";
import CompanyLab from "../../apps/CompanyLab.tsx";
import SkillDNA from "../../apps/SkillDNA.tsx";
import Twin from "../../apps/Twin.tsx";
import VoiceInterview from "../../apps/VoiceInterview.tsx";
import DeepWork from "../../apps/DeepWork.tsx";
import Visualizer from "../../apps/Visualizer.tsx";
import Achievements from "../../apps/Achievements.tsx";
import Monitor from "../../apps/Monitor.tsx";
import Terminal from "../../apps/Terminal.tsx";
import Constellation from "../../apps/Constellation.tsx";
import Settings from "../../apps/Settings.tsx";
import Studio from "../../apps/Studio.tsx";
import InterviewApp from "../../apps/Interview.tsx";
import { Button, EmptyState, Loading } from "../../ui";

/** Loaded only when someone opens it, so the charts library stays out of everyone else's download. */
const AdminConsole = lazy(() => import("../../apps/admin/AdminConsole.tsx"));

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
        <Route path="/contest" element={<Contest />} />
        <Route path="/adaptive" element={<Practice />} />
        <Route path="/adaptive/new/:topic" element={<Practice />} />
        <Route path="/adaptive/session/:id" element={<Practice />} />
        <Route path="/stress" element={<StressLab />} />
        <Route path="/skills" element={<SkillDNA />} />
        <Route path="/twin" element={<Twin />} />
        <Route path="/voice" element={<VoiceInterview />} />
        <Route path="/admin" element={<Suspense fallback={<Loading label="Loading Admin Console" />}><AdminConsole /></Suspense>} />
        <Route path="/admin/:section" element={<Suspense fallback={<Loading label="Loading Admin Console" />}><AdminConsole /></Suspense>} />
        <Route path="/admin/:section/:sub" element={<Suspense fallback={<Loading label="Loading Admin Console" />}><AdminConsole /></Suspense>} />
        <Route path="/focus" element={<DeepWork />} />
        <Route path="/focus/:slug" element={<DeepWork />} />
        <Route path="/visualizer" element={<Visualizer />} />
        <Route path="/visualizer/:id" element={<Visualizer />} />
        <Route path="/terminal" element={<Terminal />} />
        <Route path="/constellation" element={<Constellation />} />
        <Route path="/constellation/:id" element={<Constellation />} />
        <Route path="/achievements" element={<Achievements />} />
        <Route path="/monitor" element={<Monitor />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppBoundary>
  );
});
