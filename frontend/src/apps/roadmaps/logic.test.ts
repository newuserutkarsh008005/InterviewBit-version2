import { describe, expect, it } from "vitest";
import type { RoadmapMap, StageRow } from "../../services/roadmaps.ts";
import { nextStage, summary, waitText } from "./logic.ts";

const row = (position: number, status: StageRow["status"]): StageRow => ({ slug: `s${position}`, title: `S${position}`, position, status, tasks: 0, questions: 5, topicsDone: 0, topicsTotal: 0 });
const map = (...statuses: StageRow["status"][]): RoadmapMap => ({ slug: "r", title: "R", summary: "", enrolled: true, passPercent: 50, sections: [{ slug: "a", title: "A", objective: "", milestone: "", weeks: "", stages: statuses.map((s, i) => row(i + 1, s)) }] });

describe("roadmap helpers", () => {
  it("carries on with the open stage, then one skipped past", () => {
    expect(nextStage(map("passed", "open", "locked"))?.slug).toBe("s2");
    expect(nextStage(map("passed", "skipped", "passed"))?.slug).toBe("s2");
    expect(nextStage(map("passed", "passed"))).toBeNull();
  });
  it("counts passed stages", () => { expect(summary(map("passed", "skipped", "open", "locked"))).toEqual({ total: 4, passed: 1 }); });
  it("writes the wait, and nothing once it is over", () => {
    const now = Date.parse("2026-12-17T10:00:00Z");
    expect(waitText("2026-12-17T10:09:30Z", now)).toBe("9m 30s");
    expect(waitText("2026-12-17T10:00:20Z", now)).toBe("20s");
    expect(waitText("2026-12-17T09:59:00Z", now)).toBeNull();
    expect(waitText(null, now)).toBeNull();
  });
});

import { layoutRoadmap, MAP } from "./logic.ts";

describe("the roadmap map", () => {
  const two: RoadmapMap = { ...map("passed", "open", "locked", "locked", "locked"), sections: [
    { slug: "a", title: "A", objective: "", milestone: "Can do A", weeks: "", stages: [row(1, "passed"), row(2, "open"), row(3, "locked")] },
    { slug: "b", title: "B", objective: "", milestone: "Can do B", weeks: "", stages: [row(4, "locked"), row(5, "locked")] }] };
  const layout = layoutRoadmap(two);
  it("puts every stage and a milestone per section on the path, in order", () => {
    expect(layout.nodes.map((n) => n.id)).toEqual(["s1", "s2", "s3", "a-milestone", "s4", "s5", "b-milestone"]);
    expect(layout.nodes.filter((n) => n.kind === "milestone")).toHaveLength(2);
  });
  it("labels the first stage of each section, and only that one", () => {
    expect(layout.nodes.filter((n) => n.sectionLabel).map((n) => [n.id, n.sectionLabel])).toEqual([["s1", "A"], ["s4", "B"]]);
  });
  it("snakes: the second row runs the other way and no two nodes share a spot", () => {
    const [n1, n2, n3, n4, n5] = layout.nodes;
    expect(n1!.x).toBeLessThan(n2!.x); expect(n2!.x).toBeLessThan(n3!.x);
    expect(n4!.x).toBe(n3!.x); expect(n4!.y).toBeGreaterThan(n3!.y); // the turn goes straight down on the outside
    expect(n5!.x).toBeLessThan(n4!.x);
    expect(new Set(layout.nodes.map((n) => `${n.x},${n.y}`)).size).toBe(layout.nodes.length);
  });
  it("never lets two cards overlap", () => {
    const boxes = layout.nodes.map((n) => ({ l: n.x - n.w / 2, r: n.x + n.w / 2, t: n.y - n.h / 2, b: n.y + n.h / 2 }));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!, b = boxes[j]!;
      expect(a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b).toBe(false);
    }
  });
  it("joins each node to the next, lit once the one it leaves is passed, and keeps everything inside the picture", () => {
    expect(layout.edges).toHaveLength(layout.nodes.length - 1);
    expect(layout.edges[0]!.status).toBe("passed"); expect(layout.edges[1]!.status).toBe("open");
    for (const n of layout.nodes) { expect(n.x - n.w / 2 - MAP.reach * 1.3).toBeGreaterThanOrEqual(0); expect(n.x + n.w / 2 + MAP.reach * 1.3).toBeLessThanOrEqual(layout.width); expect(n.y + n.h / 2).toBeLessThan(layout.height); }
    for (const e of layout.edges) for (const [x, y] of [e.from, e.to]) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(layout.width); expect(y).toBeGreaterThan(0); }
  });
  it("starts and ends each edge on the side of a card, not inside it", () => {
    const first = layout.edges[0]!, a = layout.nodes[0]!, b = layout.nodes[1]!;
    expect(first.from).toEqual([a.x + a.w / 2, a.y]); expect(first.to).toEqual([b.x - b.w / 2, b.y]);
  });
  it("carries topic progress onto the card", () => {
    const map2: RoadmapMap = { ...two, sections: [{ ...two.sections[0]!, stages: [{ ...row(1, "open"), topicsDone: 3, topicsTotal: 12 }] }] };
    expect(layoutRoadmap(map2).nodes[0]).toMatchObject({ done: 3, total: 12 });
  });
  it("marks a milestone passed only when its whole section is", () => {
    const done = layoutRoadmap({ ...two, sections: [{ ...two.sections[0]!, stages: [row(1, "passed"), row(2, "passed")] }] });
    expect(done.nodes.find((n) => n.id === "a-milestone")!.status).toBe("passed");
    expect(layout.nodes.find((n) => n.id === "a-milestone")!.status).toBe("locked");
  });
});

describe("project review helpers", () => {
  it("accepts public GitHub addresses and explains the rest", async () => {
    const { checkRepo, verdict } = await import("./logic.ts");
    expect(checkRepo("https://github.com/me/app")).toBeNull();
    expect(checkRepo(" https://github.com/me/app/tree/main ")).toBeNull();
    expect(checkRepo("github.com/me/app")).toMatch(/full address/);
    expect(checkRepo("https://gitlab.com/me/app")).toMatch(/github\.com/);
    expect(checkRepo("http://github.com/me/app")).toMatch(/github\.com/);
    expect(checkRepo("https://github.com/me")).toMatch(/name and a project/);
    expect([95, 75, 55, 10].map(verdict)).toEqual(["Excellent", "Good", "Getting there", "Needs work"]);
  });
});

describe("where resource links open", () => {
  it("sends YouTube videos and playlists to the player, other https pages to the reader, and refuses the rest", async () => {
    const { playerPath, readerPath, fromReaderId, inAppPath } = await import("./links.ts");
    expect(playerPath("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("/player/dQw4w9WgXcQ");
    expect(playerPath("https://youtu.be/dQw4w9WgXcQ?t=5")).toBe("/player/dQw4w9WgXcQ");
    expect(playerPath("https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=x")).toBe("/player/dQw4w9WgXcQ");
    expect(playerPath("https://www.youtube.com/playlist?list=PLu0W_9lII9ajyk081To1Cbt2eI5913SsL")).toBe("/player/playlist/PLu0W_9lII9ajyk081To1Cbt2eI5913SsL");
    for (const bad of ["http://youtube.com/watch?v=dQw4w9WgXcQ", "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ", "https://www.youtube.com/watch?v=short", "https://www.youtube.com/results?search_query=x", "nope"]) expect(playerPath(bad), bad).toBeNull();
    const notes = "https://react.dev/learn?x=é";
    expect(fromReaderId(readerPath(notes)!.replace("/reader/", ""))).toBe(new URL(notes).href);
    expect(readerPath("http://react.dev")).toBeNull(); expect(readerPath("https://u:p@react.dev")).toBeNull(); expect(readerPath("javascript:alert(1)")).toBeNull();
    expect(fromReaderId("aHR0cDovL2V4YW1wbGUuY29t")).toBeNull(); // http
    expect(fromReaderId("!!!")).toBeNull();
    expect(inAppPath("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toMatch(/^\/player\//); expect(inAppPath("https://react.dev/learn")).toMatch(/^\/reader\//);
    expect(inAppPath("https://www.youtube.com/@MPrashant")).toBeNull(); // a channel page cannot be framed
  });
});
