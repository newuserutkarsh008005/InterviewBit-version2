import type { Environment } from "../../config/environment.js";
import { OnlineCompilerProvider } from "../execution/onlinecompiler.provider.js";
import type { TimeoutExecutor } from "./timeout.js";

/** What settling a timeout needs to judge the last snapshot. Without an enabled provider nothing can be judged, so none is given. */
export function timeoutExecutor(env: Environment): TimeoutExecutor | undefined {
  if (env.EXECUTION_PROVIDER !== "onlinecompiler") return undefined;
  return {
    provider: new OnlineCompilerProvider({ baseUrl: env.ONLINECOMPILER_BASE_URL, apiKey: env.ONLINECOMPILER_API_KEY ?? "", timeoutMs: env.ONLINECOMPILER_REQUEST_TIMEOUT }),
    maxTestCases: env.ONLINECOMPILER_MAX_TEST_CASES
  };
}
