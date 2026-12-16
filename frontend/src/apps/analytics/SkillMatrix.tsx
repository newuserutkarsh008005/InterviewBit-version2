import { useMemo, useState } from "react";
import { getSkills, type Skills } from "../../services/profile.ts";
import { Button, EmptyState } from "../../ui";
import { useResource } from "../data.ts";
import { Resource } from "../parts.tsx";
import { skillLevel } from "./calendar.ts";
import "./analytics.css";

const NAMES: Record<string, string> = { EASY: "Easy", MEDIUM: "Medium", HARD: "Hard" };

/** Topic by difficulty. Each cell shows what you solved out of what you tried, coloured by the share, with how many exist, so gaps are easy to see. */
export function SkillMatrix() {
  const state = useResource("skills", getSkills, 60_000);
  const [all, setAll] = useState(false);
  return (
    <section aria-labelledby="skills-h">
      <h2 id="skills-h">Skill map</h2>
      <Resource state={state} label="the skill map">{(skills) => <Grid skills={skills} all={all} setAll={setAll} />}</Resource>
    </section>
  );
}

function Grid({ skills, all, setAll }: { skills: Skills; all: boolean; setAll: (v: boolean) => void }) {
  const rows = useMemo(() => skills.topics.filter((t) => all || t.attempted > 0), [skills, all]);
  const untried = skills.topics.length - skills.topics.filter((t) => t.attempted > 0).length;
  if (skills.topics.length === 0) return <EmptyState icon="analytics" title="No questions yet" description="The question bank has no topics to map." />;
  return (
    <>
      <p className="app-muted">Each cell is solved of tried, and how many questions exist. Green means most of what you tried is solved; red means little is. Grey cells are untried.</p>
      {rows.length === 0 ? <EmptyState icon="analytics" title="Nothing attempted yet" description="Submit a solution and the topics you try appear here." /> : (
        <table className="skill-matrix">
          <thead><tr><th scope="col">Topic</th>{skills.difficulties.map((d) => <th key={d} scope="col">{NAMES[d]}</th>)}<th scope="col" className="skill-total">Total</th></tr></thead>
          <tbody>{rows.map((t) => (
            <tr key={t.slug}>
              <th scope="row" className="skill-name">{t.name}</th>
              {skills.difficulties.map((d) => {
                const c = t.cells[d]!;
                const none = c.available === 0 && c.attempted === 0;
                return (
                  <td key={d} className="skill-cell" data-level={skillLevel(c.attempted, c.solved)} data-none={none || undefined}
                    title={`${t.name}, ${NAMES[d]}: ${c.solved} solved of ${c.attempted} tried, ${c.available} in the bank`}>
                    {none ? "–" : <>{c.solved}/{c.attempted}<small>{c.available} exist</small></>}
                  </td>
                );
              })}
              <td className="skill-total">{t.solved}/{t.attempted} · {t.available}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {untried > 0 && <Button variant="quiet" onClick={() => setAll(!all)}>{all ? "Hide topics I have not tried" : `Show ${untried} topic${untried === 1 ? "" : "s"} I have not tried`}</Button>}
    </>
  );
}
