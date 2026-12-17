import { z } from "zod";

const resource = z.object({ kind: z.enum(["video", "notes"]), creator: z.string().min(1), language: z.enum(["hi", "en"]), topic: z.string().min(1), url: z.string().url().nullable(), status: z.enum(["unverified", "found", "official", "verified"]) })
  .refine((r) => r.status === "unverified" || r.url, "only an unverified resource may have no link");
const task = z.object({
  id: z.string().min(1), title: z.string().min(1), kind: z.enum(["mini", "major", "capstone"]), brief: z.string().min(1),
  rubric: z.array(z.object({ criterion: z.string().min(1), points: z.number().int().min(1) })).min(1)
}).refine((t) => t.rubric.reduce((n, r) => n + r.points, 0) === 100, "a rubric must add to 100");
const question = z.object({ question: z.string().min(1), options: z.array(z.string().min(1)).min(2).max(6), answer: z.number().int().min(0), explanation: z.string() })
  .refine((q) => q.answer < q.options.length, "the answer must be one of the options");
const video = z.object({ title: z.string().min(1), creator: z.string().min(1), language: z.enum(["hi", "en"]), url: z.string().url(), status: z.enum(["found", "official", "verified"]) });
const topic = z.object({ title: z.string().min(1), video: video.nullable().default(null), subtopics: z.array(z.string().min(1)).default([]) });
const stage = z.object({ id: z.string().regex(/^[a-z0-9-]+$/), title: z.string().min(1), topics: z.array(topic).min(1), resources: z.array(resource), tasks: z.array(task), unlockQuestions: z.array(question) });
const section = z.object({ id: z.string().regex(/^[a-z0-9-]+$/), title: z.string().min(1), objective: z.string(), weeks: z.string(), milestone: z.string(), stages: z.array(stage).min(1) });
export const roadmapFile = z.object({ track: z.string().regex(/^[a-z0-9-]+$/), title: z.string().min(1), source: z.string().optional(), sections: z.array(section).min(1) }).passthrough();
export type RoadmapFile = z.infer<typeof roadmapFile>;

/** Reads a roadmap file, listing every problem at once with where it is. */
export function readRoadmap(input: unknown): { roadmap: RoadmapFile | null; errors: string[] } {
  const parsed = roadmapFile.safeParse(input);
  const errors: string[] = parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  if (parsed.success) {
    const seen = new Set<string>();
    for (const s of parsed.data.sections) for (const st of s.stages) {
      if (seen.has(st.id)) errors.push(`stage ${st.id} appears twice`);
      seen.add(st.id);
      for (const t of st.tasks) { if (seen.has(t.id)) errors.push(`task ${t.id} appears twice`); seen.add(t.id); }
    }
  }
  return { roadmap: errors.length ? null : parsed.data!, errors };
}
