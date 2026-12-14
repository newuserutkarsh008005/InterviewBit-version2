import { useEffect, useState } from "react";
import { Link, Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";
import Editor from "@monaco-editor/react";
import { api } from "./api";

type Question = { slug: string; title: string; difficulty: string; rating: number; topic: { name: string }; subtopic?: { name: string }; statement: string; constraints?: string[]; starterCode?: Record<string, string>; visibleTests?: Array<{ stdin: string; category: string }> };

function Layout({ children }: { children: React.ReactNode }) {
  return <div className="app-shell"><aside className="sidebar"><Link className="brand" to="/"><span>IB</span><b>InterviewBit</b></Link><nav><Link to="/">Dashboard</Link><Link to="/questions">Questions</Link><Link to="/interview">Interview</Link><Link to="/reports">Reports</Link></nav><div className="auth"><a className="google-signin" href="http://localhost:4000/api/v1/auth/google">Sign in with Google</a></div></aside><main>{children}</main></div>;
}

function Dashboard() {
  const [profile, setProfile] = useState<any>(null);
  const [history, setHistory] = useState<any>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    Promise.all([
      api<any>("/auth/me").catch(() => null),
      api<any>("/interviews?limit=100").catch(() => null)
    ]).then(([user, interviews]) => { setProfile(user); setHistory(interviews); }).catch((e) => setError(e.message));
  }, []);
  const completed = history?.items?.filter((item: any) => item.status === "COMPLETED").length ?? 0;
  const solved = history?.items?.reduce((sum: number, item: any) => sum + (item.questions?.filter((q: any) => q.status === "SOLVED").length || 0), 0) ?? 0;
  return (
    <Layout>
      <header className="page-header"><div><p className="eyebrow">CANDIDATE OVERVIEW</p><h1>{profile?.name ? `Welcome, ${profile.name}` : "Candidate dashboard"}</h1></div><Link className="primary" to="/interview">Start interview</Link></header>
      {error && <div className="error">{error}</div>}
      <section className="grid four">
        <article><span>Rating</span><strong>{profile?.rating ?? "—"}</strong><small>{profile ? "Authenticated profile" : "Sign in to view"}</small></article>
        <article><span>Solved in interviews</span><strong>{history ? solved : "—"}</strong><small>{completed} completed</small></article>
        <article><span>Interview history</span><strong>{history?.total ?? "—"}</strong><small>Persisted sessions</small></article>
        <article><span>Role</span><strong>{profile?.role ?? "—"}</strong><small>Authorization role</small></article>
      </section>
      <section className="card"><h2>Recommended next step</h2><p>{completed ? "Review your interview history and target weak patterns." : "Complete an interview to create a measurable skill profile."}</p><Link className="secondary" to="/questions">Browse questions</Link></section>
    </Layout>
  );
}

function Questions() {
  const [items, setItems] = useState<Question[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { api<Question[]>("/questions").then(setItems).catch((e) => setError(e.message)); }, []);
  return <Layout><header className="page-header"><div><p className="eyebrow">QUESTION BANK</p><h1>Practice questions</h1></div></header>{error && <div className="error">{error}</div>}<section className="question-list">{items.map((q) => <Link className="question-row" key={q.slug} to={`/questions/${q.slug}`}><div><strong>{q.title}</strong><small>{q.topic?.name}</small></div><span className={`difficulty ${q.difficulty?.toLowerCase()}`}>{q.difficulty}</span><b>{q.rating}</b></Link>)}</section></Layout>;
}

function QuestionWorkspace() {
  const { slug } = useParams();
  const [question, setQuestion] = useState<Question | null>(null);
  const [language, setLanguage] = useState("python");
  const [code, setCode] = useState("");
  const [stdin, setStdin] = useState("");
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState("");
  useEffect(() => { if (slug) api<Question>(`/questions/${slug}`).then((q) => { setQuestion(q); setCode(q.starterCode?.[language] || ""); }).catch((e) => setError(e.message)); }, [slug]);
  useEffect(() => { if (question) setCode(question.starterCode?.[language] || ""); }, [language]);
  async function run() {
    setError(""); setResult(null);
    try { const csrf = await api<{csrfToken:string}>("/auth/csrf"); const data = await api<any>("/execution/run", { method:"POST", headers:{"x-csrf-token":csrf.csrfToken}, body: JSON.stringify({ language, sourceCode:code, stdin }) }); setResult(data); } catch(e:any) { setError(e.message); }
  }
  return (
    <Layout>
      <div className="workspace">
        <section className="prompt">
          <p className="eyebrow">{question?.topic?.name}</p>
          <h1>{question?.title || "Loading..."}</h1>
          {error && <div className="error">{error}</div>}
          <p>{question?.statement}</p>
          {(question?.constraints?.length ?? 0) > 0 && (
            <>
              <h3>Constraints</h3>
              <ul>
                {question?.constraints?.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </>
          )}
        </section>
        <section className="editor-panel">
          <div className="editor-toolbar">
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            >
              <option value="python">Python</option>
              <option value="javascript">JavaScript</option>
              <option value="cpp">C++</option>
              <option value="c">C</option>
              <option value="java">Java</option>
            </select>
            <button onClick={run}>Run</button>
          </div>
          <Editor
            height="420px"
            language={language === "cpp" ? "cpp" : language}
            value={code}
            onChange={(v) => setCode(v || "")}
            theme="vs-dark"
            options={{ fontSize: 14, minimap: { enabled: false } }}
          />
          <textarea
            className="stdin"
            value={stdin}
            onChange={(e) => setStdin(e.target.value)}
            placeholder="Custom input"
          />
          <div className="result">
            {result ? (
              <>
                <b>{result.verdict}</b>
                <pre>
                  {result.stdout || result.exception || result.stderr || "No output"}
                </pre>
              </>
            ) : (
              "Run a test to see results"
            )}
          </div>
        </section>
      </div>
    </Layout>
  );
}

function Interview() {
  const navigate = useNavigate();
  const [error, setError] = useState("");

  async function create(mode: "ADAPTIVE" | "COMPANY" | "STRESS") {
    setError("");
    try {
      const csrf = await api<{ csrfToken: string }>("/auth/csrf");
      const interview = await api<any>("/interviews", {
        method: "POST",
        headers: { "x-csrf-token": csrf.csrfToken },
        body: JSON.stringify({ mode, durationSec: mode === "STRESS" ? 2700 : 3600 })
      });
      navigate(`/interviews/${interview.id}`);
    } catch (e: any) {
      setError(e.message);
    }
  }

  return (
    <Layout>
      <header className="page-header">
        <div><p className="eyebrow">INTERVIEW MODE</p><h1>Choose a session</h1></div>
      </header>
      {error && <div className="error">{error}</div>}
      <section className="mode-grid">
        <button onClick={() => create("ADAPTIVE")}><strong>Adaptive</strong><span>Rating-based, weakness-aware practice.</span></button>
        <button onClick={() => create("COMPANY")}><strong>Company</strong><span>Prepare for company-specific patterns.</span></button>
        <button onClick={() => create("STRESS")}><strong>Stress</strong><span>Timed practice with recovery analytics.</span></button>
      </section>
    </Layout>
  );
}

function InterviewSession() {
  const { id } = useParams();
  const [interview, setInterview] = useState<any>(null);
  const [language, setLanguage] = useState("python");
  const [code, setCode] = useState("");
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState("");
  const [remaining, setRemaining] = useState<number | null>(null);

  async function refresh() {
    if (!id) return;
    try {
      const data = await api<any>(`/interviews/${id}`);
      setInterview(data);
      const first = data.questions?.[0];
      if (first?.question?.starterCode) setCode((first.question.starterCode as Record<string, string>)?.[language] || "");
    } catch (e: any) { setError(e.message); }
  }

  useEffect(() => { refresh(); }, [id]);

  useEffect(() => {
    if (!interview?.durationSec) return;
    const base = interview.startedAt ? new Date(interview.startedAt).getTime() + interview.durationSec * 1000 : null;
    if (!base) { setRemaining(interview.durationSec); return; }
    const timer = window.setInterval(() => setRemaining(Math.max(0, Math.floor((base - Date.now()) / 1000))), 1000);
    return () => window.clearInterval(timer);
  }, [interview]);

  async function mutate(action: "start" | "pause" | "resume" | "complete" | "abandon") {
    try {
      const csrf = await api<{ csrfToken: string }>("/auth/csrf");
      await api<any>(`/interviews/${id}/${action}`, { method: "POST", headers: { "x-csrf-token": csrf.csrfToken } });
      await refresh();
    } catch (e: any) { setError(e.message); }
  }

  async function submit() {
    const first = interview?.questions?.[0];
    if (!first) { setError("This interview has no selected question."); return; }
    try {
      setError(""); setResult(null);
      const csrf = await api<{ csrfToken: string }>("/auth/csrf");
      const data = await api<any>("/submissions", {
        method: "POST",
        headers: { "x-csrf-token": csrf.csrfToken },
        body: JSON.stringify({ interviewQuestionId: first.id, kind: "SUBMIT", language, sourceCode: code, stdin: "" })
      });
      setResult(data); await refresh();
    } catch (e: any) { setError(e.message); }
  }

  const first = interview?.questions?.[0]?.question;
  return (
    <Layout>
      <header className="page-header">
        <div><p className="eyebrow">{interview?.mode || "INTERVIEW"}</p><h1>{first?.title || "Loading session..."}</h1></div>
        <div className="editor-toolbar">
          <b>{remaining == null ? "Not started" : `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`}</b>
          {interview?.status === "CREATED" && <button onClick={() => mutate("start")}>Start</button>}
          {interview?.status === "ACTIVE" && <button onClick={() => mutate("pause")}>Pause</button>}
          {interview?.status === "PAUSED" && <button onClick={() => mutate("resume")}>Resume</button>}
          {interview?.status !== "COMPLETED" && interview?.status !== "ABANDONED" && <button onClick={() => mutate("abandon")}>Abandon</button>}
          {interview?.status === "ACTIVE" && <button onClick={() => mutate("complete")}>Complete</button>}
        </div>
      </header>
      {error && <div className="error">{error}</div>}
      <div className="workspace">
        <section className="prompt"><p>{first?.statement}</p></section>
        <section className="editor-panel">
          <div className="editor-toolbar">
            <select value={language} onChange={(e) => setLanguage(e.target.value)}>
              <option value="python">Python</option><option value="javascript">JavaScript</option><option value="cpp">C++</option><option value="c">C</option><option value="java">Java</option>
            </select>
            <button onClick={submit} disabled={interview?.status !== "ACTIVE"}>Submit</button>
          </div>
          <Editor height="420px" language={language === "cpp" ? "cpp" : language} value={code} onChange={(value) => setCode(value || "")} theme="vs-dark" />
          <div className="result">{result ? <><b>{result.verdict}</b><pre>{result.stderr || result.compileOutput || result.stdout || "No output"}</pre></> : "Submit code to see the result"}</div>
        </section>
      </div>
    </Layout>
  );
}

function Reports() {
  const [history, setHistory] = useState<any>(null);
  const [error, setError] = useState("");
  useEffect(() => { api<any>("/interviews?limit=100").then(setHistory).catch((e) => setError(e.message)); }, []);

  return (
    <Layout>
      <header className="page-header"><div><p className="eyebrow">INTERVIEW HISTORY</p><h1>Reports</h1></div></header>
      {error && <div className="error">{error}</div>}
      {!history?.items?.length && <section className="card"><p>No interviews recorded yet.</p></section>}
      <section className="question-list">
        {history?.items?.map((item: any) => (
          <Link className="question-row" key={item.id} to={`/interviews/${item.id}`}>
            <div><strong>{item.mode} interview</strong><small>{item.status} · {new Date(item.createdAt).toLocaleString()}</small></div>
            <span>{item.questions?.length ?? 0} questions</span>
            <b>{item.status}</b>
          </Link>
        ))}
      </section>
    </Layout>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Dashboard />} />
      <Route path="/questions" element={<Questions />} />
      <Route path="/questions/:slug" element={<QuestionWorkspace />} />
      <Route path="/interview" element={<Interview />} />
      <Route path="/interviews/:id" element={<InterviewSession />} />
      <Route path="/reports" element={<Reports />} />
      <Route path="/auth/callback" element={<Navigate to="/" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
