export type ExecutionState = "not_configured" | "unreachable" | "reachable_unverified" | "verified";
export type ExecutionSetup =
  | { configured: false; name: string; reason: string }
  | { configured: true; provider: { name: string; baseUrl: string; ping(): Promise<void> } };

export type ExecutionVerification = { provider: string; baseUrl: string; verifiedAt: string };

export interface HealthReport {
  status: "ok" | "degraded" | "down";
  api: { status: "up" };
  database: { status: "up" | "down"; latencyMs: number | null };
  execution: { status: ExecutionState; provider: string; detail: string; verifiedAt: string | null };
  checkedAt: string;
}

export interface HealthDeps {
  pingDatabase(): Promise<unknown>;
  execution: ExecutionSetup;
  readVerification(): Promise<ExecutionVerification | null>;
  now?: () => number;
  executionCacheMs?: number;
}

export function createHealthCheck(deps: HealthDeps): () => Promise<HealthReport> {
  const { now = Date.now, executionCacheMs = 60_000 } = deps;
  let cached: { at: number; reachable: Promise<boolean> } | null = null;

  async function database(): Promise<HealthReport["database"]> {
    const started = now();
    try {
      await deps.pingDatabase();
      return { status: "up", latencyMs: now() - started };
    } catch {
      return { status: "down", latencyMs: null };
    }
  }

  async function execution(): Promise<HealthReport["execution"]> {
    const setup = deps.execution;
    if (!setup.configured) {
      return { status: "not_configured", provider: setup.name, detail: setup.reason, verifiedAt: null };
    }
    const { provider } = setup;
    if (!cached || now() - cached.at >= executionCacheMs) {
      cached = { at: now(), reachable: provider.ping().then(() => true, () => false) };
    }
    if (!(await cached.reachable)) {
      return { status: "unreachable", provider: provider.name, detail: "The API did not answer", verifiedAt: null };
    }
    const record = await deps.readVerification();
    if (record?.provider === provider.name && record.baseUrl === provider.baseUrl) {
      return {
        status: "verified",
        provider: provider.name,
        detail: "Test programs ran correctly at the time shown; not re-run since",
        verifiedAt: record.verifiedAt,
      };
    }
    return {
      status: "reachable_unverified",
      provider: provider.name,
      detail: "The API answers, but real code execution has not been verified",
      verifiedAt: null,
    };
  }

  return async () => {
    const [db, exec] = await Promise.all([database(), execution()]);
    const status = db.status === "down" ? "down" : exec.status === "verified" ? "ok" : "degraded";
    return { status, api: { status: "up" }, database: db, execution: exec, checkedAt: new Date(now()).toISOString() };
  };
}
