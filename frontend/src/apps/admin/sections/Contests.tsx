import { useEffect, useMemo, useState } from "react";
import { Button, SegmentedControl } from "../../../ui";
import {
  cancelContest, classify, contestFlags, contestLeaderboard, contestRegistrations, createContest, createFromCompany, deleteDraftContest, disqualify, getAdminContest, getContest, listAdminContests, previewFromCompany, publishContest,
  setContestProblems, type ContestRow, type Flag,
} from "../../../services/admin.ts";
import { listCompanies } from "../../../services/learning.ts";
import { useAdmin } from "../AdminContext.tsx";
import { contestProblems, picksProblem, slugify, toIso, type Pick } from "../logic.ts";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { DataTable, type Column } from "../ui/DataTable.tsx";
import { FilterSelect } from "../ui/Filters.tsx";
import { when } from "../ui/format.ts";
import { ProblemEditor } from "../ui/ProblemEditor.tsx";
import { SimpleTable } from "../ui/SimpleTable.tsx";
import { FailureView, Load } from "../ui/States.tsx";
import { useLoad } from "../ui/useLoad.ts";

type Tab = "list" | "company" | "manual";
const STATUSES = [{ value: "DRAFT", label: "Draft" }, { value: "PUBLISHED", label: "Published" }, { value: "CANCELLED", label: "Cancelled" }];
const tone = (c: ContestRow) => (c.status === "CANCELLED" ? "bad" : c.status === "DRAFT" ? "warn" : c.phase === "active" ? "good" : undefined);

export default function Contests() {
  const [tab, setTab] = useState<Tab>("list");
  const [created, setCreated] = useState<ContestRow | null>(null);
  const [version, setVersion] = useState(0);
  return (
    <div className="adm-work">
      <SegmentedControl label="Contest tools" value={tab} onChange={setTab} options={[{ value: "list", label: "Contests" }, { value: "company", label: "Create from a company" }, { value: "manual", label: "Build manually" }]} />
      {created && <p className="app-notice" role="status">Created “{created.title}” as {created.status.toLowerCase()}. Find it under Contests.</p>}
      {tab === "list" ? <List version={version} /> : tab === "company" ? <FromCompany onCreated={(c) => { setCreated(c); setVersion((v) => v + 1); setTab("list"); }} /> : <Manual onCreated={(c) => { setCreated(c); setVersion((v) => v + 1); setTab("list"); }} />}
    </div>
  );
}

function List({ version }: { version: number }) {
  const { openDrawer, drawerKey, closeDrawer } = useAdmin();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const [bump, setBump] = useState(0);
  useEffect(() => setPage(1), [status]);
  const state = useLoad(() => listAdminContests({ ...(status && { status }), page, limit: 20 }), [status, page, version, bump]);
  const columns: Column<ContestRow>[] = [
    { key: "title", label: "Contest", render: (c) => c.title },
    { key: "status", label: "Status", render: (c) => <span className="adm-badge" data-tone={tone(c)}>{c.status.toLowerCase()}</span> },
    { key: "phase", label: "Phase", render: (c) => c.phase },
    { key: "when", label: "Window", render: (c) => `${when(c.startsAt)} – ${when(c.endsAt)}` },
    { key: "p", label: "Problems", align: "end", render: (c) => c.problemCount },
    { key: "n", label: "Participants", align: "end", render: (c) => c.participants ?? "—" },
  ];
  return (
    <section className="adm-section" aria-label="Contests">
      <div className="adm-filters"><FilterSelect label="Status" value={status} onChange={setStatus} options={STATUSES} /></div>
      {state.failure && !state.data ? <FailureView failure={state.failure} label="the contest list" onRetry={state.reload} /> : (
        <DataTable caption="Contests" columns={columns} rows={state.data?.items ?? []} rowKey={(c) => c.id} page={page} limit={state.data?.limit ?? 20} total={state.data?.total ?? 0} onPage={setPage} loading={state.loading}
          onOpen={(c) => openDrawer({ key: c.id, title: c.title, content: <ContestPanel id={c.id} onChanged={() => setBump((b) => b + 1)} onGone={() => { closeDrawer(); setBump((b) => b + 1); }} /> })} openLabel={(c) => `Show ${c.title}`} selectedKey={drawerKey} />
      )}
    </section>
  );
}

type Act = "publish" | "cancel" | "delete" | null;
function ContestPanel({ id, onChanged, onGone }: { id: string; onChanged: () => void; onGone: () => void }) {
  const base = useLoad(() => getContest(id), [id]);
  const detail = useLoad(() => getAdminContest(id), [id]);
  const board = useLoad(() => contestLeaderboard(id), [id]);
  const regs = useLoad(() => contestRegistrations(id), [id]);
  const flags = useLoad(() => contestFlags(id), [id]);
  const [act, setAct] = useState<Act>(null);
  const [dq, setDq] = useState<Flag | null>(null);
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<Pick[] | null>(null);
  const [saveError, setSaveError] = useState("");

  const refresh = () => { base.reload(); detail.reload(); onChanged(); };
  const saveProblems = async () => {
    setSaveError("");
    try { await setContestProblems(id, editing!); setEditing(null); setNotice("Problems saved."); refresh(); } catch (e) { setSaveError(classify(e).message); }
  };

  return (
    <Load state={base} label="this contest">{(c) => (
      <>
        <dl className="adm-kv"><dt>Status</dt><dd>{c.status.toLowerCase()} · {c.phase}</dd><dt>Window</dt><dd>{when(c.startsAt)} – {when(c.endsAt)}</dd><dt>Duration</dt><dd>{Math.round(c.durationSec / 60)} min</dd><dt>Company</dt><dd>{c.companySlug ?? "—"}</dd><dt>Participants</dt><dd>{c.participants ?? "—"}</dd></dl>
        {notice && <p className="app-notice" role="status">{notice}</p>}
        <div className="adm-row">
          {c.status === "DRAFT" && <Button variant="primary" onClick={() => setAct("publish")}>Publish…</Button>}
          {c.status === "PUBLISHED" && <Button data-danger onClick={() => setAct("cancel")}>Cancel contest…</Button>}
          {c.status === "DRAFT" && <Button data-danger onClick={() => setAct("delete")}>Delete draft…</Button>}
        </div>
        <section className="adm-card" aria-label="Problems"><h3>Problems</h3>
          {detail.failure ? <p className="app-muted">{detail.failure.kind === "unavailable" ? "The problem list is not available yet: the server does not offer contest details for admins." : detail.failure.message}</p>
            : !detail.data ? <p className="app-muted">Loading…</p> : editing ? (
              <>
                <ProblemEditor picks={editing} onChange={setEditing} titles={Object.fromEntries(detail.data.problems.map((p) => [p.questionSlug, p.title ?? p.questionSlug]))} />
                {saveError && <p className="app-alert" role="alert">{saveError}</p>}
                <div className="adm-row"><Button variant="primary" disabled={Boolean(picksProblem(editing))} onClick={() => void saveProblems()}>Save problems</Button><Button onClick={() => setEditing(null)}>Cancel</Button></div>
              </>
            ) : (
              <>
                <SimpleTable caption="Problems" rows={detail.data.problems} rowKey={(p) => p.questionSlug} columns={[{ key: "n", label: "#", render: (p) => p.position }, { key: "t", label: "Problem", render: (p) => p.title ?? p.questionSlug }, { key: "p", label: "Points", align: "end", render: (p) => p.points }]} />
                {c.status === "DRAFT" ? <Button onClick={() => setEditing(detail.data!.problems.map((p) => ({ questionSlug: p.questionSlug, points: p.points })))}>Edit problems</Button> : <p className="app-muted">Problems can only be edited while the contest is a draft.</p>}
              </>
            )}
        </section>
        <section className="adm-card" aria-label="Registrations"><h3>Registrations</h3>
          {regs.failure ? <p className="app-muted">{regs.failure.kind === "unavailable" ? "Not available yet: the server does not list registrations." : regs.failure.message}</p> : !regs.data ? <p className="app-muted">Loading…</p>
            : <SimpleTable caption="Registrations" rows={regs.data.items} rowKey={(r) => r.userId} empty="Nobody has registered." columns={[{ key: "n", label: "Name", render: (r) => r.name ?? "(no name)" }, { key: "t", label: "Registered", render: (r) => when(r.registeredAt) }]} />}
        </section>
        <section className="adm-card" aria-label="Leaderboard"><h3>Leaderboard</h3>
          <Load state={board} label="the leaderboard" empty={(b) => b.items.length === 0}>{(b) => <SimpleTable caption="Leaderboard" rows={b.items} rowKey={(r) => `${r.rank}-${r.name}`} columns={[{ key: "r", label: "Rank", align: "end", render: (r) => r.rank }, { key: "n", label: "Name", render: (r) => r.name ?? "(no name)" }, { key: "s", label: "Score", align: "end", render: (r) => r.score }, { key: "v", label: "Solved", align: "end", render: (r) => r.solved }, { key: "p", label: "Penalty", align: "end", render: (r) => `${r.penaltyMin} min` }]} />}</Load>
        </section>
        <section className="adm-card" aria-label="Flags"><h3>Worth a look</h3>
          <p className="app-muted">Simple signals, not verdicts. Disqualifying removes someone from the standings and keeps their data.</p>
          {flags.failure ? <p className="app-muted">{flags.failure.kind === "unavailable" ? "Not available yet: the server does not produce flags." : flags.failure.message}</p> : !flags.data ? <p className="app-muted">Loading…</p>
            : <SimpleTable caption="Flags" rows={flags.data} rowKey={(f) => `${f.userId}${f.kind}`} empty="Nothing flagged." columns={[{ key: "n", label: "Who", render: (f) => f.name ?? f.userId.slice(0, 8) }, { key: "k", label: "Signal", render: (f) => f.kind }, { key: "d", label: "Detail", render: (f) => f.detail }, { key: "a", label: "", render: (f) => <Button data-danger onClick={() => setDq(f)}>Disqualify…</Button> }]} />}
        </section>

        <ConfirmDialog open={act === "publish"} onClose={() => setAct(null)} requireReason={false} confirmLabel="Publish" title="Publish this contest?" description="It becomes visible to everyone and people can register. Problems can no longer be edited."
          onConfirm={async () => { await publishContest(id); setNotice("Published."); refresh(); }} />
        <ConfirmDialog open={act === "cancel"} onClose={() => setAct(null)} danger confirmLabel="Cancel contest" title="Cancel this contest?" description="Registrants are told it is cancelled. The contest and its data are kept."
          onConfirm={async (reason) => { await cancelContest(id, reason); setNotice("Cancelled."); refresh(); }} />
        <ConfirmDialog open={act === "delete"} onClose={() => setAct(null)} danger confirmLabel="Delete draft" title="Delete this draft?" description="A draft is removed for good. Published contests can only be cancelled, never deleted."
          onConfirm={async () => { await deleteDraftContest(id); onGone(); }} />
        <ConfirmDialog open={dq !== null} onClose={() => setDq(null)} danger confirmLabel="Disqualify" title={`Disqualify ${dq?.name ?? "this participant"}?`} description="They are removed from the standings. Their submissions are kept."
          onConfirm={async (reason) => { await disqualify(id, dq!.userId, reason); setNotice("Disqualified."); board.reload(); flags.reload(); }} />
      </>
    )}</Load>
  );
}

function useWindow() {
  const [startsAt, setStarts] = useState(""); const [endsAt, setEnds] = useState(""); const [durationMin, setDuration] = useState(90);
  return { startsAt, endsAt, durationMin, setStarts, setEnds, setDuration };
}

function FromCompany({ onCreated }: { onCreated: (c: ContestRow) => void }) {
  const companies = useLoad(listCompanies, []);
  const [companySlug, setCompany] = useState(""); const [title, setTitle] = useState(""); const [count, setCount] = useState(5);
  const w = useWindow();
  const [picks, setPicks] = useState<Pick[] | null>(null);
  const [info, setInfo] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const name = companies.data?.find((c) => c.slug === companySlug)?.name ?? companySlug;
  const slug = useMemo(() => slugify(title || (companySlug && w.startsAt ? `${companySlug}-${w.startsAt.slice(0, 10)}` : "")), [title, companySlug, w.startsAt]);
  const problems = companySlug ? contestProblems({ title: title || "x", slug, startsAt: w.startsAt, endsAt: w.endsAt, durationMin: w.durationMin, problemCount: count }) : ["Choose a company."];
  const reset = () => { setPicks(null); setInfo(""); setError(""); };

  const preview = async () => {
    setBusy(true); setError(""); setInfo("");
    try {
      const r = await previewFromCompany({ companySlug, startsAt: toIso(w.startsAt), endsAt: toIso(w.endsAt), durationSec: w.durationMin * 60, problemCount: count });
      setPicks(r.selection.map((s) => ({ questionSlug: s.slug, points: s.points })));
    } catch (e) {
      const f = classify(e);
      if (f.kind === "unavailable" || /dryrun|unrecognized/i.test(f.message)) setInfo("The server cannot preview a selection yet. You can still create the contest and it will choose the problems itself, or build one manually.");
      else setError(f.message);
    } finally { setBusy(false); }
  };
  const create = async (publish: boolean) => {
    const base = { startsAt: toIso(w.startsAt), endsAt: toIso(w.endsAt), durationSec: w.durationMin * 60 };
    const made = picks
      ? await createContest({ ...base, slug, title: title || `${name} contest`, companySlug, problems: picks })
      : await createFromCompany({ companySlug, title: title || undefined, slug: slug || undefined, ...base, problemCount: count, publish });
    if (picks && publish) return publishContest(made.id);
    return made;
  };

  return (
    <section className="adm-card" aria-label="Create from a company"><h3>Create from a company</h3>
      <p className="app-muted">Problems come from the company's tagged questions, easy to hard. Preview first to see the picks, change them if you like, then create a draft.</p>
      <div className="adm-form">
        <label>Company<select value={companySlug} onChange={(e) => { setCompany(e.target.value); reset(); }}><option value="">Choose…</option>{(companies.data ?? []).map((c) => <option key={c.slug} value={c.slug}>{c.name ?? c.slug} ({c.questionCount})</option>)}</select></label>
        <label>Title (optional)<input value={title} maxLength={200} onChange={(e) => { setTitle(e.target.value); }} /></label>
        <div className="adm-row"><label>Starts<input type="datetime-local" value={w.startsAt} onChange={(e) => { w.setStarts(e.target.value); reset(); }} /></label><label>Ends<input type="datetime-local" value={w.endsAt} onChange={(e) => { w.setEnds(e.target.value); reset(); }} /></label></div>
        <div className="adm-row"><label>Duration (minutes)<input type="number" min={5} max={480} value={w.durationMin} onChange={(e) => { w.setDuration(Number(e.target.value)); reset(); }} /></label><label>Problems<input type="number" min={2} max={10} value={count} onChange={(e) => { setCount(Number(e.target.value)); reset(); }} /></label></div>
        {companySlug && problems.length > 0 && <ul className="app-muted" role="status">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        <div className="adm-row"><Button disabled={problems.length > 0 || busy} onClick={() => void preview()}>{busy ? "Working…" : "Preview selection"}</Button></div>
        {info && <p className="adm-note" role="status">{info}</p>}{error && <p className="app-alert" role="alert">{error}</p>}
        {picks && <><h4>Selection (change it freely)</h4><ProblemEditor picks={picks} onChange={setPicks} /></>}
        <div className="adm-row">
          <Button variant="primary" disabled={problems.length > 0 || busy || (picks !== null && Boolean(picksProblem(picks)))} onClick={() => { setBusy(true); setError(""); create(false).then((c) => onCreated(c as ContestRow), (e) => setError(classify(e).message)).finally(() => setBusy(false)); }}>Create as draft</Button>
          <Button disabled={problems.length > 0 || busy || (picks !== null && Boolean(picksProblem(picks)))} onClick={() => setPublishing(true)}>Create and publish…</Button>
        </div>
      </div>
      <ConfirmDialog open={publishing} onClose={() => setPublishing(false)} requireReason={false} confirmLabel="Create and publish" title="Create and publish?" description="It becomes visible to everyone straight away and cannot have its problems edited."
        onConfirm={async () => { onCreated((await create(true)) as ContestRow); }} />
    </section>
  );
}

function Manual({ onCreated }: { onCreated: (c: ContestRow) => void }) {
  const [title, setTitle] = useState(""); const [description, setDescription] = useState("");
  const w = useWindow();
  const [picks, setPicks] = useState<Pick[]>([]);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const slug = slugify(title);
  const problems = [...contestProblems({ title, slug, startsAt: w.startsAt, endsAt: w.endsAt, durationMin: w.durationMin }), ...(slug ? [] : ["The title must contain letters or digits."]), ...[picksProblem(picks)].filter(Boolean)];
  return (
    <section className="adm-card" aria-label="Build manually"><h3>Build a contest by hand</h3>
      <div className="adm-form">
        <label>Title<input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></label>
        <label>Description<textarea rows={3} value={description} maxLength={5000} onChange={(e) => setDescription(e.target.value)} /></label>
        <div className="adm-row"><label>Starts<input type="datetime-local" value={w.startsAt} onChange={(e) => w.setStarts(e.target.value)} /></label><label>Ends<input type="datetime-local" value={w.endsAt} onChange={(e) => w.setEnds(e.target.value)} /></label>
          <label>Duration (minutes)<input type="number" min={5} max={480} value={w.durationMin} onChange={(e) => w.setDuration(Number(e.target.value))} /></label></div>
        <h4>Problems</h4><ProblemEditor picks={picks} onChange={setPicks} />
        {problems.length > 0 && <ul className="app-muted" role="status">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        {error && <p className="app-alert" role="alert">{error}</p>}
        <Button variant="primary" disabled={problems.length > 0 || busy} onClick={() => { setBusy(true); setError(""); createContest({ slug, title: title.trim(), description, startsAt: toIso(w.startsAt), endsAt: toIso(w.endsAt), durationSec: w.durationMin * 60, problems: picks }).then(onCreated, (e) => setError(classify(e).message)).finally(() => setBusy(false)); }}>Create as draft</Button>
      </div>
    </section>
  );
}
