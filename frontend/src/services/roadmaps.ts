import { api } from "../api.ts";
import { post } from "./learning.ts";

export type StageStatus = "locked" | "open" | "passed" | "skipped";
export type RoadmapCard = { slug: string; title: string; summary: string; stages: number; passed: number; enrolled: boolean };
export type StageRow = { slug: string; title: string; position: number; status: StageStatus; tasks: number; questions: number; topicsDone: number; topicsTotal: number };
export type SectionRow = { slug: string; title: string; objective: string; milestone: string; weeks: string; stages: StageRow[] };
export type RoadmapMap = { slug: string; title: string; summary: string; enrolled: boolean; passPercent: number; sections: SectionRow[] };
export type Rubric = Array<{ criterion: string; points: number }>;
export type TopicVideo = { title: string | null; creator: string | null; language: string | null; url: string };
export type SubTopic = { id: string; title: string; done: boolean };
export type TopicNode = { id: string; title: string; done: boolean; video: TopicVideo | null; subtopics: SubTopic[] };
export type StageDetail = {
  slug: string; title: string; status: StageStatus; questions: number; retryAt: string | null;
  canJump?: boolean; topics?: TopicNode[];
  resources?: Array<{ kind: "video" | "notes"; creator: string; language: string; topic: string; url: string }>;
  tasks?: Array<{ id: string; kind: "mini" | "major" | "capstone"; title: string; brief: string; rubric: Rubric }>;
};
export type TestQuestion = { id: string; prompt: string; options: string[] };
export type TestRun = { id: string; kind: "stage" | "jump"; passPercent: number; questions: TestQuestion[] };
export type TestResult = {
  percent: number; correct: number; total: number; passed: boolean; passPercent: number; opened: string | null;
  results: Array<{ id: string; prompt: string; options: string[]; chosen: number | null; answer: number; correct: boolean; explanation: string }>;
};

const at = encodeURIComponent;
export const listRoadmaps = () => api<RoadmapCard[]>("/roadmaps");
export const getRoadmap = (slug: string) => api<RoadmapMap>(`/roadmaps/${at(slug)}`);
export const enroll = (slug: string) => post<{ enrolled: boolean }>(`/roadmaps/${at(slug)}/enroll`);
export const getStage = (slug: string, stage: string) => api<StageDetail>(`/roadmaps/${at(slug)}/stages/${at(stage)}`);
export const startStageTest = (slug: string, stage: string) => post<TestRun>(`/roadmaps/${at(slug)}/stages/${at(stage)}/test`);
export const startJumpTest = (slug: string, stage: string) => post<TestRun>(`/roadmaps/${at(slug)}/stages/${at(stage)}/jump-test`);
export const submitTest = (id: string, answers: Array<{ questionId: string; option: number }>) => post<TestResult>(`/roadmap-tests/${at(id)}/submit`, { answers });
export const setTopicDone = (slug: string, topicId: string, done: boolean) => post<{ topics: TopicNode[] }>(`/roadmaps/${at(slug)}/topics/${at(topicId)}`, { done }, "PUT");

export type Review = { criterion: string; points: number; score: number; reason: string; file: string | null };
export type Submission = {
  id: string; task?: string; repoUrl: string; deployedUrl: string | null; status: "reviewing" | "done" | "failed";
  total: number | null; summary: string | null; criteria: Review[] | null; error: string | null; createdAt: string; finishedAt: string | null;
};
export type Submissions = { limit: number; available: boolean; submissions: Submission[] };
export const listSubmissions = (slug: string, task: string) => api<Submissions>(`/roadmaps/${at(slug)}/tasks/${at(task)}/submissions`);
export const getSubmission = (id: string) => api<Submission>(`/roadmap-submissions/${at(id)}`);
export const submitProject = (slug: string, task: string, repoUrl: string, deployedUrl?: string) =>
  post<Submission>(`/roadmaps/${at(slug)}/tasks/${at(task)}/submissions`, { repoUrl, ...(deployedUrl ? { deployedUrl } : {}) });

export type InterviewQuestion = { id: string; prompt: string; file: string | null };
export type Interview = {
  id: string; submission: string; status: "preparing" | "asking" | "scoring" | "done" | "failed";
  questions: InterviewQuestion[] | null; answers: Array<{ id: string; text: string; score: number; feedback: string }> | null;
  total: number | null; summary: string | null; error: string | null;
};
export const ANSWER_MAX = 1200;
export const getInterview = (submissionId: string) => api<{ available: boolean; limit: number; interview: Interview | null }>(`/roadmap-submissions/${at(submissionId)}/interview`);
export const pollInterview = (id: string) => api<Interview>(`/roadmap-interviews/${at(id)}`);
export const startInterview = (submissionId: string) => post<Interview>(`/roadmap-submissions/${at(submissionId)}/interview`);
export const sendAnswers = (id: string, answers: Array<{ id: string; text: string }>) => post<Interview>(`/roadmap-interviews/${at(id)}/answers`, { answers });
