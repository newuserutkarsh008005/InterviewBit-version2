import { useEffect } from "react";
import { Link, useParams } from "react-router-dom";
import { useShell } from "./context.ts";
import { listDrafts } from "../os/drafts/store.ts";
import { fetchQuestions, getAttempts, getMetadata, getQuestionStats, getTopics, listSubmissions, type Difficulty, type QuestionFilters } from "../services/learning.ts";
import { Button, EmptyState, SegmentedControl, TextField } from "../ui";
import { useResource, useViewState } from "./data.ts";
import { App, Difficulty as Badge, listKeys, Resource, verdictLabel } from "./parts.tsx";
import { ProblemPane } from "./ProblemPane.tsx";

type View = { search: string; level: "all" | Difficulty; sort: "default" | "title" | "rating" | "difficulty"; order: "asc" | "desc"; topic: string; subtopic: string; pattern: string; company: string; status: "all" | "solved" | "attempted" | "new"; slug: string };
const INITIAL: View = { search: "", level: "all", sort: "rating", order: "asc", topic: "", subtopic: "", pattern: "", company: "", status: "all", slug: "" };

export default function Explorer() {
  const { owner, user } = useShell();
  const [view, setView] = useViewState<View>("explorer", INITIAL);
  const patch = (next: Partial<View>) => setView({ ...view, ...next });
  // /questions/by/topic/<slug> and /questions/by/pattern/<slug> open the list already filtered (from the palette, terminal and constellation)
  const { kind, slug: wanted } = useParams();
  useEffect(() => {
    if (!wanted || (kind !== "topic" && kind !== "pattern")) return;
    setView({ ...view, topic: kind === "topic" ? wanted : "", subtopic: "", pattern: kind === "pattern" ? wanted : "", slug: "" });
  }, [kind, wanted]);
  const filters: QuestionFilters = { topic: view.topic || undefined, subtopic: view.subtopic || undefined, pattern: view.pattern || undefined, company: view.company || undefined, difficulty: view.level === "all" ? undefined : view.level, sort: view.sort, order: view.order };
  const key = JSON.stringify(filters);
  const questions = useResource(`explorer:${key}`, () => fetchQuestions(filters), 2 * 60_000);
  const topics = useResource("topics", getTopics, 10 * 60_000);
  const meta = useResource("metadata", getMetadata, 10 * 60_000);
  // Progress comes from this account's practice submissions: interview submissions are not tied to a problem name in the API.
  const practice = useResource(user ? `practice-submissions:${user.id}` : null, () => listSubmissions("practice").then((page) => page.items), 60_000);
  const solved = new Set(practice.data?.filter((s) => s.kind === "SUBMIT" && s.verdict === "ACCEPTED").map((s) => s.questionSlug));
  const tried = new Set(practice.data?.filter((s) => s.kind === "SUBMIT").map((s) => s.questionSlug));
  const drafted = new Set(listDrafts(owner).map((draft) => draft.id.replace("practice:", "")));
  const statusOf = (slug: string) => (solved.has(slug) ? "solved" : tried.has(slug) ? "attempted" : "new");

  const tree = Array.isArray(topics.data) ? topics.data : [];
  const topic = tree.find((t) => t.slug === view.topic);
  const clearable = view.topic || view.subtopic || view.pattern || view.company || view.level !== "all" || view.search || view.status !== "all";

  return (
    <App name="explorer" title="Problem Explorer" meta="Only problems the server currently publishes." actions={<Button variant="quiet" onClick={() => { questions.reload(); topics.reload(); }}>Refresh</Button>}>
      <nav className="exp-topics" aria-label="Topics">
        <button type="button" aria-pressed={!view.topic} onClick={() => patch({ topic: "", subtopic: "", pattern: "", slug: "" })}>All{meta.data ? <small>{meta.data.total}</small> : null}</button>
        {tree.map((t) => <button key={t.slug} type="button" aria-pressed={view.topic === t.slug} onClick={() => patch({ topic: t.slug, subtopic: "", pattern: "", slug: "" })}>{t.name}<small>{t.count}</small></button>)}
      </nav>
      <div className="app-filters">
        <TextField label="Search" icon="search" type="search" value={view.search} onChange={(e) => patch({ search: e.target.value })} placeholder="Title or topic" />
        <label className="app-select">Subtopic<select value={view.subtopic} disabled={!topic} onChange={(e) => patch({ subtopic: e.target.value, slug: "" })}><option value="">{topic ? "Any" : "Choose a topic"}</option>{topic?.subtopics.map((s) => <option key={s.slug} value={s.slug}>{s.name} ({s.count})</option>)}</select></label>
        <label className="app-select">Pattern<select value={view.pattern} onChange={(e) => patch({ pattern: e.target.value, slug: "" })}><option value="">Any</option>{(topic ? topic.patterns : tree.flatMap((t) => t.patterns)).map((p) => <option key={p.slug} value={p.slug}>{p.name} ({p.count})</option>)}</select></label>
        {!!meta.data?.companies?.length && <label className="app-select">Company<select value={view.company} onChange={(e) => patch({ company: e.target.value, slug: "" })}><option value="">Any</option>{meta.data.companies.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>}
        <SegmentedControl label="Difficulty" value={view.level} onChange={(level) => patch({ level, slug: "" })} options={[{ value: "all", label: "All" }, { value: "EASY", label: "Easy" }, { value: "MEDIUM", label: "Medium" }, { value: "HARD", label: "Hard" }]} />
        <label className="app-select">Sort<select value={`${view.sort}:${view.order}`} onChange={(e) => { const [sort, order] = e.target.value.split(":") as [View["sort"], View["order"]]; patch({ sort, order }); }}>
          <option value="rating:asc">Rating, low to high</option><option value="rating:desc">Rating, high to low</option><option value="difficulty:asc">Easiest first</option><option value="difficulty:desc">Hardest first</option><option value="title:asc">Title A to Z</option><option value="default:asc">Bank order</option></select></label>
        {user && <label className="app-select" title="Based on your practice submissions">Progress<select value={view.status} onChange={(e) => patch({ status: e.target.value as View["status"] })}><option value="all">Any</option><option value="solved">Solved</option><option value="attempted">Attempted</option><option value="new">Not started</option></select></label>}
        {clearable && <Button variant="quiet" onClick={() => setView({ ...INITIAL, sort: view.sort, order: view.order })}>Clear filters</Button>}
      </div>
      <Resource state={questions} label="questions">{(all) => {
        const needle = view.search.trim().toLowerCase();
        const items = all.filter((q) => `${q.title} ${q.topic?.name} ${q.subtopic?.name ?? ""}`.toLowerCase().includes(needle) && (view.status === "all" || statusOf(q.slug) === view.status));
        const selected = items.find((q) => q.slug === view.slug) ?? items[0];
        return (
          <>
            <p className="app-muted" role="status">{items.length} of {all.length} problems{user && practice.data ? ` · progress from your ${practice.data.length} most recent practice runs` : ""}</p>
            {!selected ? <EmptyState title="No matching problems" description={all.length ? "Try different filters." : "The server has no published problems for these filters."} action={clearable ? <Button onClick={() => setView({ ...INITIAL })}>Clear filters</Button> : undefined} /> : (
              <div className="app-split">
                <ul className="app-list" aria-label="Problems" onKeyDown={listKeys}>{items.map((q) => (
                  <li key={q.slug}><button type="button" aria-pressed={q.slug === selected.slug} onClick={() => patch({ slug: q.slug })}>
                    <span>{q.title}{user && statusOf(q.slug) !== "new" && <em className="exp-status" data-status={statusOf(q.slug)}> · {statusOf(q.slug)}</em>}{drafted.has(q.slug) && <em title="You have a draft"> · draft</em>}</span>
                    <Badge level={q.difficulty} /><code>{q.rating}</code>
                  </button></li>
                ))}</ul>
                <Detail key={selected.slug} question={selected} status={user ? statusOf(selected.slug) : undefined} />
              </div>
            )}
          </>
        );
      }}</Resource>
    </App>
  );
}

function Detail({ question, status }: { question: import("../pages/types.ts").Question; status?: string }) {
  const { user } = useShell();
  const stats = useResource(user ? `qstats:${question.slug}` : null, () => getQuestionStats(question.slug), 5 * 60_000);
  const attempts = useResource(user ? `attempts:${question.slug}` : null, () => getAttempts(question.slug).then((p) => p.items), 30_000);
  const mine = attempts.data?.filter((a) => a.kind === "SUBMIT" && a.status === "COMPLETED") ?? [];
  return (
    <article className="app-detail">
      <h2>{question.title}</h2>
      <p className="app-muted">{question.topic?.name}{question.subtopic ? ` / ${question.subtopic.name}` : ""} · rated {question.rating}{status && status !== "new" ? ` · ${status} in practice` : ""}</p>
      <ProblemPane question={question} />
      <dl className="exp-facts">
        {stats.data?.testCases && <>
          <div><dt>Submissions, all users</dt><dd>{stats.data.submissions}</dd></div>
          <div><dt>Acceptance</dt><dd>{stats.data.acceptanceRate === null ? "No submissions yet" : `${Math.round(stats.data.acceptanceRate * 100)}%`}</dd></div>
          <div><dt>Test cases</dt><dd>{stats.data.testCases.total} ({stats.data.testCases.visible} shown)</dd></div>
        </>}
        {user && attempts.data && <div><dt>Your graded submissions</dt><dd>{mine.length ? `${mine.length}, latest ${verdictLabel(mine[0]!.verdict)}` : "None yet"}</dd></div>}
      </dl>
      <div className="os-row">
        <Link className="os-button" data-variant="primary" to={`/studio/${question.slug}`}>Solve in Code Studio</Link>
        {question.topic?.slug && <Link className="os-button" to={`/adaptive/new/${question.topic.slug}`}>Practice this topic</Link>}
      </div>
    </article>
  );
}
