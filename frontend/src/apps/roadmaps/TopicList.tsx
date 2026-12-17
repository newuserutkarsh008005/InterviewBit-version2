import { useEffect, useState } from "react";
import { ResourceLink } from "./ResourceLink.tsx";
import { Icon } from "../../ui/icons";
import { setTopicDone, type TopicNode } from "../../services/roadmaps.ts";

/** The stage's checklist. Ticking is the student's own tracking: it never opens a stage, only the test does that. */
export function TopicList({ slug, topics, onChanged }: { slug: string; topics: TopicNode[]; onChanged: () => void }) {
  const [live, setLive] = useState<TopicNode[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => setLive(null), [topics]);
  const shown = live ?? topics;
  const toggle = async (id: string, done: boolean) => {
    setBusy(true); setProblem("");
    try { setLive((await setTopicDone(slug, id, done)).topics); onChanged(); }
    catch (e) { setProblem((e as Error).message); }
    finally { setBusy(false); }
  };
  const items = shown.flatMap((t) => (t.subtopics.length ? t.subtopics : [t]));
  const ticked = items.filter((t) => t.done).length;
  return (
    <section aria-labelledby="rm-topics" className="rm-topics">
      <div className="rm-row"><h3 id="rm-topics">What to learn</h3><span className="app-muted" role="status">{ticked} of {items.length} ticked</span></div>
      {problem && <p className="app-alert" role="alert">{problem}</p>}
      <ul className="rm-topic-list">
        {shown.map((t) => {
          const some = t.subtopics.some((s) => s.done);
          return (
            <li key={t.id} className="rm-topic" data-done={t.done || undefined}>
              <div className="rm-topic-head">
                <label className="rm-tick">
                  <input type="checkbox" checked={t.done} disabled={busy} ref={(el) => { if (el) el.indeterminate = !t.done && some; }} onChange={(e) => void toggle(t.id, e.target.checked)} />
                  <span className="rm-box" aria-hidden="true" />
                  <strong>{t.title}</strong>
                </label>
                {t.video && (
                  <ResourceLink className="rm-video" url={t.video.url} title={t.video.title ?? "Video"}>
                    <Icon name="play" /><span>{t.video.creator && t.video.creator !== "YouTube" ? t.video.creator : "Watch"}{t.video.language ? ` · ${t.video.language === "hi" ? "Hindi" : "English"}` : ""}</span>
                  </ResourceLink>)}
              </div>
              {t.subtopics.length > 0 && (
                <ul className="rm-sub-list">
                  {t.subtopics.map((sub) => (
                    <li key={sub.id}><label className="rm-tick"><input type="checkbox" checked={sub.done} disabled={busy} onChange={(e) => void toggle(sub.id, e.target.checked)} /><span className="rm-box" aria-hidden="true" /><span>{sub.title}</span></label></li>))}
                </ul>)}
            </li>);
        })}
      </ul>
    </section>
  );
}
