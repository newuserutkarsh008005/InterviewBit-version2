/* Knowledge graph, as GET /knowledge-graph, /knowledge-graph/user and /knowledge-graph/path return it today. */
import { api } from "../api.ts";
import { asList, type Difficulty } from "./learning.ts";

export type NodeType = "topic" | "subtopic" | "pattern" | "question" | "user";
export type Mastery = { attempted: number; solved: number; solveRate: number; confidence: number };
export type GraphNode = {
  id: string; type: NodeType; slug: string; label: string;
  /** Problems under this node (topics, subtopics and patterns). */
  questions?: number; topic?: string; difficulty?: Difficulty; rating?: number | null;
  /** Present only in the signed-in graph. null means no attempts yet. */
  mastery?: Mastery | null; practised?: boolean; solved?: boolean;
};
export type EdgeType = "CONTAINS" | "USES_PATTERN" | "PRACTICED_BY";
export type GraphEdge = { from: string; to: string; type: EdgeType };
export type Graph = { nodes: GraphNode[]; edges: GraphEdge[]; edgeTypesAvailable: string[]; personal: boolean };

export async function getGraph(personal: boolean): Promise<Graph> {
  const g = await api<{ nodes: GraphNode[]; edges: GraphEdge[]; edgeTypesAvailable?: string[] }>(personal ? "/knowledge-graph/user" : "/knowledge-graph?questions=true");
  return { nodes: asList<GraphNode>(g.nodes), edges: asList<GraphEdge>(g.edges), edgeTypesAvailable: asList<string>(g.edgeTypesAvailable), personal };
}

export type PathStatus = "weak" | "new" | "progressing";
export type PathStep = { order: number; status: PathStatus; pattern: { id: string; slug: string; name: string }; topic: string; evidence: string; remaining: number };
export type LearningPath = { policy: string; order: string; steps: PathStep[] };
export async function getLearningPath(): Promise<LearningPath> {
  const p = await api<LearningPath>("/knowledge-graph/path");
  return { policy: p.policy, order: p.order, steps: asList<PathStep>(p.steps) };
}
