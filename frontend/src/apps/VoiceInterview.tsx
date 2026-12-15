import { useEffect, useState } from "react";
import { Button, EmptyState, Loading } from "../ui";
import { activeVoiceInterview, deleteVoiceInterview, getVoiceInterview, getVoiceReport, voiceConfig, voiceError, type VoiceActive, type VoiceConfig, type VoiceLevel, type VoiceStart } from "../services/voice.ts";
import { useShell } from "./context.ts";
import { useResource } from "./data.ts";
import { App, Resource, SignedIn, Unavailable } from "./parts.tsx";
import { roomFrom, type Room } from "./voice/conversation.ts";
import { ReportView } from "./voice/ReportView.tsx";
import { VoiceRoom } from "./voice/VoiceRoom.tsx";
import { VoiceSetup } from "./voice/VoiceSetup.tsx";
import "./voice/voice.css";

type View =
  | { kind: "checking" }
  | { kind: "resume"; session: NonNullable<VoiceActive["session"]> }
  | { kind: "setup" }
  | { kind: "room"; id: string; room: Room; role: string; level: VoiceLevel; startedAt: string; speakFirst: boolean }
  | { kind: "done"; id: string; report: Record<string, unknown>; role?: string; level?: string };

/** Voice Interview: set up, talk, finish. An interview left open is found again, so nobody is stuck behind one. */
export default function VoiceInterview() {
  const config = useResource("voice-config", voiceConfig, 60_000);
  return (
    <App name="voice" title="Voice Interview" meta="An AI interviewer that listens and speaks. It starts from your resume and your target role. Only text is sent to the server, never audio.">
      <SignedIn what="Voice Interview">
        <Resource state={config} label="voice interview settings">{(c) => !c.enabled ? (
          <Unavailable icon="alert" title="Voice interviews are not turned on" missing="The server has voice interviews switched off or no AI provider configured. Nothing is lost: try again later." />
        ) : <Flow config={c} />}</Resource>
      </SignedIn>
    </App>
  );
}

function Flow({ config }: { config: VoiceConfig }) {
  const { notify } = useShell();
  const [view, setView] = useState<View>({ kind: "checking" });
  const [problem, setProblem] = useState("");
  const [working, setWorking] = useState(false);
  const [confirmAbandon, setConfirmAbandon] = useState(false);

  // Only the id of the last finished interview is kept, so its report can be reopened after a refresh. The report itself stays on the server.
  const LAST = "ibos.voice.lastReport";
  const [lastId, setLastId] = useState<string | null>(() => { try { return sessionStorage.getItem(LAST); } catch { return null; } });
  const remember = (id: string | null) => { setLastId(id); try { if (id) sessionStorage.setItem(LAST, id); else sessionStorage.removeItem(LAST); } catch { /* storage blocked */ } };

  async function look() {
    setProblem("");
    try { const found = await activeVoiceInterview(); setView(found.active && found.session ? { kind: "resume", session: found.session } : { kind: "setup" }); }
    catch (e) { setProblem(voiceError(e)); setView({ kind: "setup" }); }
  }
  async function reopen(id: string) {
    setWorking(true); setProblem("");
    try { setView({ kind: "done", id, report: (await getVoiceReport(id)).report }); }
    catch (e) { remember(null); setProblem(voiceError(e)); }
    finally { setWorking(false); }
  }
  useEffect(() => { void look(); }, []);

  async function resume(id: string) {
    setWorking(true); setProblem("");
    try {
      const s = await getVoiceInterview(id);
      if (s.status !== "ACTIVE") { setView({ kind: "setup" }); setProblem("That interview has already ended."); return; }
      setView({ kind: "room", id, room: roomFrom(s), role: s.targetRole, level: s.level, startedAt: s.startedAt, speakFirst: false });
    } catch (e) { setProblem(voiceError(e)); }
    finally { setWorking(false); }
  }
  async function abandon(id: string) {
    setWorking(true); setProblem("");
    try { await deleteVoiceInterview(id); setConfirmAbandon(false); setView({ kind: "setup" }); }
    catch (e) { setProblem(voiceError(e)); }
    finally { setWorking(false); }
  }
  const started = (start: VoiceStart, who: { targetRole: string; level: VoiceLevel }) =>
    setView({ kind: "room", id: start.id, role: who.targetRole, level: who.level, startedAt: new Date().toISOString(), speakFirst: start.speak !== false,
      room: roomFrom({ stage: start.stage, question: null, readyToFinish: false, turns: [{ position: start.turn.position, speaker: "AI", stage: start.stage, text: start.turn.text }] }) });

  if (view.kind === "checking") return <Loading label="Looking for an interview in progress" />;
  if (view.kind === "setup") return <>{problem && <p className="app-alert" role="alert">{problem}</p>}
    {lastId && <p className="app-notice" role="status">Your last interview report is still saved. <Button variant="quiet" onClick={() => void reopen(lastId)} disabled={working}>{working ? "Opening…" : "View it"}</Button></p>}<VoiceSetup config={config} onStarted={started} onActive={() => void look()} /></>;
  if (view.kind === "resume") {
    const s = view.session;
    return (
      <div className="voice-started">
        <EmptyState icon="inbox" title="You have an interview in progress" description={`${s.targetRole}, stage ${s.stage.toLowerCase()}, started ${new Date(s.startedAt).toLocaleString()}. Carry on where you left off, or abandon it to start a new one.`} />
        {problem && <p className="app-alert" role="alert">{problem}</p>}
        {confirmAbandon
          ? <div className="os-row"><span>Abandon it and delete the resume text?</span><Button variant="primary" onClick={() => void abandon(s.id)} disabled={working}>Yes, abandon</Button><Button variant="quiet" onClick={() => setConfirmAbandon(false)}>Keep it</Button></div>
          : <div className="os-row"><Button variant="primary" onClick={() => void resume(s.id)} disabled={working}>{working ? "Opening…" : "Resume interview"}</Button><Button onClick={() => setConfirmAbandon(true)} disabled={working}>Abandon</Button></div>}
      </div>
    );
  }
  if (view.kind === "room") {
    return <VoiceRoom key={view.id} id={view.id} initial={view.room} role={view.role} level={view.level} startedAt={view.startedAt} limits={config.limits} speakFirst={view.speakFirst}
      onLeave={() => void look()} onFinished={(report) => { notify({ title: "Voice interview report is ready", body: `${view.role}. Open it any time from Voice Interview until you delete it.`, level: "success", category: "practice", appId: "voice", path: "/voice" }); remember(view.id); setView({ kind: "done", id: view.id, report, role: view.role, level: view.level }); }} />;
  }
  return <ReportView raw={view.report} role={view.role} level={view.level} onAgain={() => void look()}
    onDelete={async () => { try { await deleteVoiceInterview(view.id); } catch (e) { throw new Error(voiceError(e)); } remember(null); void look(); }} />;
}
