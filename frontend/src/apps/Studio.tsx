import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api.ts";
import { useResource, useViewState } from "./data.ts";
import { getAttempts } from "../services/learning.ts";
import { Button, EmptyState, Loading } from "../ui";
import { useShell } from "./context.ts";
import { toQuestion } from "./normalize.ts";
import { App, Difficulty } from "./parts.tsx";
import { Workbench, type ExtraTab } from "./Workbench.tsx";
import { makeRunner } from "./runner.ts";
import { ProblemPane, inputHintOf, Workspace } from "./ProblemPane.tsx";
import { AssistantPanel } from "./assistant/AssistantPanel.tsx";
import { VideoSolution } from "./VideoSolution.tsx";

export default function Studio() {
  const { slug } = useParams();
  const [last, setLast] = useViewState("studio", "");
  const navigate = useNavigate();
  if (slug && slug !== last) setLast(slug);
  // one instance per problem, so one problem's state can never be shown or saved under another's
  return <Bench key={slug ?? "scratch"} slug={slug} last={last} leave={() => { setLast(""); navigate("/studio"); }} />;
}

function Bench({ slug, last, leave }: { slug: string | undefined; last: string; leave: () => void }) {
  const { user, notify } = useShell();
  const problem = useResource(slug ? `question:${slug}` : null, async () => toQuestion(await api(`/questions/${slug}`)), 5 * 60_000);
  const question = problem.data;

  const runner = makeRunner(slug);

  if (slug && problem.error && !question) {
    return <App name="studio" title="Code Studio"><EmptyState tone="error" icon="alert" title="Could not open that problem" description={problem.error} action={<div className="os-row"><Button onClick={problem.reload}>Try again</Button><Button onClick={leave}>Open scratchpad</Button></div>} /></App>;
  }
  return (
    <App name="studio" title={slug ? question?.title ?? "Loading problem" : "Scratchpad"} meta={slug ? question && <><Difficulty level={question.difficulty} /> {question.topic?.name}</> : "Run any program. Saved as you type."}
      actions={<>
        {slug ? <Button variant="quiet" onClick={leave}>Scratchpad</Button> : last && <Link className="os-button" data-variant="quiet" to={`/studio/${last}`}>Back to problem</Link>}
        {slug && <Link className="os-button" data-variant="quiet" to={`/focus/${slug}`}>Deep work</Link>}
        <Link className="os-button" data-variant="quiet" to="/questions">Problems</Link>
      </>}>
      <Workspace problem={slug ? (!question ? <Loading label="Loading problem" /> : <ProblemPane question={question} />) : null}>
        <Workbench draftId={slug ? (question ? `practice:${slug}` : undefined) : "scratch"} draftLabel={slug ? question?.title ?? "" : "Scratchpad"} title={slug ? question?.title ?? "Problem" : "Scratchpad"}
          starterCode={question?.starterCode} inputHint={inputHintOf(question)} runner={runner}
          onDone={(kind, outcome) => { if (kind === "submit" && slug) { const v = String(outcome.verdict ?? ""); notify({ category: "practice", level: v === "ACCEPTED" ? "success" : "warning", title: v === "ACCEPTED" ? "Submission accepted" : `Submission: ${v ? v.toLowerCase().replaceAll("_", " ") : "not graded"}`, body: question?.title ?? slug, appId: "studio", path: `/studio/${slug}` }); } }}
          history={slug && user ? { key: slug, load: async () => (await getAttempts(slug)).items } : undefined}
          extraTabs={([
            ...(user ? [{ id: "assistant", label: "AI assistant", render: (panel: Parameters<ExtraTab["render"]>[0]) => <AssistantPanel ctx={panel} slug={slug} problem={question ? { title: question.title, statement: question.statement, constraints: question.constraints } : null} /> }] : []),
            ...(slug ? [{ id: "video", label: "Video solution", render: () => <VideoSolution video={question?.videoSolution} /> }] : [])
          ])} />
      </Workspace>
    </App>
  );
}
