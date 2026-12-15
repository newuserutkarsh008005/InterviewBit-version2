/*
 * Whether code execution can be trusted, without spending quota. "verified" means code has actually run
 * through the provider since this server started; reading the public compiler list proves only reachability.
 */
import type { Environment } from "../../config/environment.js";
import { OnlineCompilerProvider } from "./onlinecompiler.provider.js";

let lastSuccess: Date | null = null;
export const recordExecutionSuccess = () => { lastSuccess = new Date(); };

export type ExecutionState = "not_configured" | "unreachable" | "reachable_unverified" | "verified";
const CACHE_MS = 5 * 60_000;

export function createExecutionProbe(env: Environment) {
  const provider = new OnlineCompilerProvider({ baseUrl: env.ONLINECOMPILER_BASE_URL, apiKey: env.ONLINECOMPILER_API_KEY ?? "", timeoutMs: env.ONLINECOMPILER_REQUEST_TIMEOUT });
  let cached: { at: number; reachable: boolean } | null = null;
  return async (): Promise<{ status: ExecutionState; provider: string; detail: string; verifiedAt: string | null }> => {
    if (env.EXECUTION_PROVIDER !== "onlinecompiler") return { status: "not_configured", provider: "none", detail: "Code execution is disabled", verifiedAt: null };
    if (!env.ONLINECOMPILER_API_KEY) return { status: "not_configured", provider: "onlinecompiler", detail: "No API key is set", verifiedAt: null };
    if (lastSuccess) return { status: "verified", provider: "onlinecompiler", detail: "Code has run successfully", verifiedAt: lastSuccess.toISOString() };
    if (!cached || Date.now() - cached.at > CACHE_MS) {
      let reachable = false;
      try { reachable = (await provider.verifySupportedLanguages()).length > 0; } catch { /* unreachable */ }
      cached = { at: Date.now(), reachable };
    }
    return cached.reachable
      ? { status: "reachable_unverified", provider: "onlinecompiler", detail: "The compiler list is reachable but no code has run since the server started", verifiedAt: null }
      : { status: "unreachable", provider: "onlinecompiler", detail: "The provider did not answer", verifiedAt: null };
  };
}
