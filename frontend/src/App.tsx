import { useEffect, useState } from "react";
import { Link, Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";
import Editor from "@monaco-editor/react";
import { api } from "./api";

type Question = { slug: string; title: string; difficulty: string; rating: number; topic: { name: string }; subtopic?: { name: string }; statement: string; constraints?: string[]; starterCode?: Record<string, string>; visibleTests?: Array<{ stdin: string; category: string }> };

function Layout({ children }: { children: React.ReactNode }) {
  return <div className="app-shell"><aside className="sidebar"><Link className="brand" to="/"><span>IB</span><b>InterviewBit</b></Link><nav><Link to="/">Dashboard</Link><Link to="/questions">Questions</Link><Link to="/interview">Interview</Link><Link to="/reports">Reports</Link></nav></aside><main>{children}</main></div>;
}

function Dashboard() {
  return <Layout><header className="page-header"><div><p className="eyebrow">CANDIDATE OVERVIEW</p><h1>Good to see you.</h1></div><Link className="primary" to="/interview">Start interview</Link></header><section className="grid four"><article><span>Rating</span><strong>1200</strong><small>Baseline</small></article><article><span>Solved</span><strong>—</strong><small>Start practicing</small></article><article><span>Active streak</span><strong>—</strong><small>No sessions yet</small></article><article><span>Ready companies</span><strong>—</strong><small>Add company data</small></article></section><section className="card"><h2>Recommended next step</h2><p>Complete an interview to create a measurable skill profile.</p><Link className="secondary" to="/questions">Browse questions</Link></section></Layout>;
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
  return (
    <Layout>
      <header className="page-header">
        <div>
          <p className="eyebrow">INTERVIEW MODE</p>
          <h1>Choose a session</h1>
        </div>
      </header>
      <section className="mode-grid">
        <button onClick={() => navigate("/questions/maximum-subarray-sum")}>
          <strong>Adaptive</strong>
          <span>Rating-based, weakness-aware practice.</span>
        </button>
        <button onClick={() => navigate("/questions/maximum-subarray-sum")}>
          <strong>Company</strong>
          <span>Prepare for company-specific patterns.</span>
        </button>
        <button onClick={() => navigate("/questions/maximum-subarray-sum")}>
          <strong>Stress</strong>
          <span>Timed practice with recovery analytics.</span>
        </button>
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
      <Route
        path="/reports"
        element={
          <Layout>
            <header className="page-header">
              <div>
                <p className="eyebrow">INTERVIEW HISTORY</p>
                <h1>Reports</h1>
              </div>
            </header>
            <section className="card">
              <p>No completed interviews yet.</p>
            </section>
          </Layout>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
