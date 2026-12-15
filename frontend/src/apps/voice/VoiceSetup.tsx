import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../api.ts";
import { Button, SegmentedControl, TextField } from "../../ui";
import { createVoiceInterview, uploadResume, voiceError, type VoiceConfig, type VoiceLevel, type VoiceStart } from "../../services/voice.ts";
import { detectSpeech, EMPTY_FORM, MIC_TEXT, pdfProblem, readMicPermission, setupProblems, toRequest, type MicState, type SetupForm } from "./setup.ts";
import "./voice.css";

const LEVEL_LABEL: Record<VoiceLevel, string> = { junior: "Junior", mid: "Mid-level", senior: "Senior" };

/**
 * The Voice Interview setup form. Nothing here is kept in browser storage: the resume and job text live in this component only,
 * so closing the window clears them.
 */
export function VoiceSetup({ config, onStarted, onActive }: { config: VoiceConfig; onStarted: (start: VoiceStart, who: { targetRole: string; level: VoiceLevel }) => void; onActive: () => void }) {
  const [form, setForm] = useState<SetupForm>(EMPTY_FORM);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [mic, setMic] = useState<MicState>("unknown");
  const [shown, setShown] = useState(false);
  const busy = useRef(false); // a second click must not create a second interview before the first answer arrives
  const speech = detectSpeech(globalThis as never);
  const set = <K extends keyof SetupForm>(key: K, value: SetupForm[K]) => { setForm((f) => ({ ...f, [key]: value })); setShown(false); };

  useEffect(() => { void readMicPermission(navigator).then(setMic); }, []);

  async function checkMic() {
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop()); // only checking permission: nothing is recorded
      setMic("granted");
    } catch (e) { setMic((e as DOMException).name === "NotFoundError" ? "unavailable" : "denied"); }
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    setError(""); setNote("");
    const problem = pdfProblem(file, config.limits.resumePdfBytes);
    if (problem) { setError(problem); return; }
    setReading(true);
    try {
      const got = await uploadResume(file);
      set("resumeText", got.text);
      setNote(`Read ${got.pages} page${got.pages === 1 ? "" : "s"}.${got.truncated ? " The text was cut to fit the limit." : ""} Check it below and fix anything that was read wrongly.`);
    } catch (e) { setError(voiceError(e)); }
    finally { setReading(false); }
  }

  const problems = setupProblems(form, config);
  async function start() {
    if (busy.current) return;
    if (problems.length) { setShown(true); return; }
    busy.current = true; setStarting(true); setError("");
    try { const body = toRequest(form); onStarted(await createVoiceInterview(body), { targetRole: body.targetRole, level: body.level }); }
    catch (e) {
      // Another tab or an earlier visit already has one open: send the person to it instead of leaving them stuck.
      if (e instanceof ApiError && e.code === "VOICE_SESSION_ACTIVE") { onActive(); return; }
      setError(voiceError(e));
    }
    finally { busy.current = false; setStarting(false); }
  }

  const resumeLength = form.resumeText.trim().length;
  return (
    <form className="voice-setup" noValidate onSubmit={(e) => { e.preventDefault(); void start(); }}>
      {error && <p className="app-alert" role="alert">{error}</p>}

      <TextField label="Target role" value={form.targetRole} maxLength={120} placeholder="Backend Engineer" onChange={(e) => set("targetRole", e.target.value)} />
      <div className="voice-level"><span id="voice-level-h">Experience level</span>
      <SegmentedControl label="Experience level" value={form.level || ("" as VoiceLevel)} onChange={(v) => set("level", v)} options={config.levels.map((value) => ({ value, label: LEVEL_LABEL[value] ?? value }))} /></div>

      <section className="voice-resume" aria-labelledby="voice-resume-h">
        <h2 id="voice-resume-h">Resume</h2>
        <p className="app-muted">Upload a PDF, or paste the text. Only the text is sent, and it is deleted when the interview ends.</p>
        <label className="os-button voice-file" data-variant="default" aria-disabled={reading}>
          {reading ? "Reading PDF…" : "Upload PDF"}
          <input type="file" accept="application/pdf,.pdf" disabled={reading} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        {note && <p className="app-notice" role="status">{note}</p>}
        <label className="voice-area">Resume text
          <textarea rows={8} value={form.resumeText} onChange={(e) => set("resumeText", e.target.value)} aria-describedby="voice-resume-count" />
        </label>
        <p id="voice-resume-count" className="app-muted" data-over={resumeLength > config.limits.resumeCharacters}>{resumeLength.toLocaleString()} / {config.limits.resumeCharacters.toLocaleString()}</p>
      </section>

      <label className="voice-area">Job description (optional)
        <textarea rows={4} value={form.jobDescription} onChange={(e) => set("jobDescription", e.target.value)} />
      </label>

      <section className="voice-checks" aria-label="This device">
        <p><span className="voice-dot" data-ok={mic === "granted"} aria-hidden /> {MIC_TEXT[mic]} {mic !== "granted" && mic !== "unavailable" && <Button variant="quiet" type="button" onClick={() => void checkMic()}>Check microphone</Button>}</p>
        <p><span className="voice-dot" data-ok={speech.mode === "voice"} aria-hidden />
          {speech.mode === "voice" ? "Speaking and listening are supported" : speech.mode === "listen-only" ? "Listening works; this browser cannot speak the questions aloud" : "This browser cannot listen: you will type your answers (Chrome, Edge or Safari can listen)"}</p>
      </section>

      <label className="voice-consent">
        <input type="checkbox" checked={form.consent} onChange={(e) => set("consent", e.target.checked)} />
        <span>{config.consentText}</span>
      </label>

      {shown && problems.length > 0 && <ul className="app-alert voice-problems" role="alert">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      <div className="os-row">
        <Button type="submit" variant="primary" disabled={starting || reading}>{starting ? "Starting…" : "Start interview"}</Button>
        <span className="app-muted">You can do up to {config.limits.dailySessions} voice interviews a day.</span>
      </div>
    </form>
  );
}
