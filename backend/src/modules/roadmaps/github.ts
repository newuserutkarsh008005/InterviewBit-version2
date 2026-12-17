/*
 * Reading a student's public repository. Everything goes through GitHub's own hosts, and the owner and repository name come from a strict pattern,
 * so a submitted address can never make the server fetch anything else. Files are read as text only, with caps on size, count and time.
 */

export class RepoError extends Error {
  constructor(readonly code: "INVALID_REPO_URL" | "REPO_NOT_FOUND" | "REPO_TOO_LARGE" | "REPO_EMPTY" | "GITHUB_RATE_LIMIT" | "GITHUB_UNAVAILABLE", message: string) { super(message); }
}

export type RepoRef = { owner: string; repo: string; key: string; url: string };

const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9_])?$|^[A-Za-z0-9]$/;

/** Accepts https://github.com/owner/repo, with an optional trailing slash, .git, or a /tree/... part, and nothing else. */
export function parseRepoUrl(input: string): RepoRef | null {
  let url: URL;
  try { url = new URL(input.trim()); } catch { return null; }
  if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com" || url.username || url.password || url.port) return null;
  const [owner, rawRepo, ...rest] = url.pathname.split("/").filter(Boolean);
  const repo = rawRepo?.replace(/\.git$/i, "");
  if (!owner || !repo || !NAME.test(owner) || !NAME.test(repo) || /^\.\.?$/.test(repo)) return null;
  if (rest.length && rest[0] !== "tree" && rest[0] !== "blob") return null;
  return { owner, repo, key: `${owner}/${repo}`.toLowerCase(), url: `https://github.com/${owner}/${repo}` };
}

export type FileEntry = { path: string; size: number };

const SKIP_DIRS = /(^|\/)(node_modules|dist|build|out|coverage|\.git|\.next|\.nuxt|vendor|venv|__pycache__|\.venv|target|bin|obj|\.idea|\.vscode)(\/|$)/i;
const SKIP_FILES = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|composer\.lock|Gemfile\.lock|poetry\.lock|\.DS_Store)$|\.min\.(js|css)$|\.map$/i;
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|svg|bmp|pdf|zip|gz|tar|mp4|mov|mp3|wav|woff2?|ttf|otf|eot|exe|dll|so|class|jar|pyc|db|sqlite|lock)$/i;
const SOURCE = /\.(html?|css|scss|js|jsx|mjs|cjs|ts|tsx|vue|svelte|py|java|go|rs|rb|php|c|cpp|cs|sql|prisma|json|ya?ml|toml|md|txt|sh|env\.example)$/i;

/** How useful a file is for judging a project, high first: the README and manifest, then entry points, then other source, then tests. */
export function priority(path: string): number {
  const name = path.split("/").pop()!.toLowerCase();
  const depth = path.split("/").length;
  if (/^readme(\.\w+)?$/.test(name)) return 100 - depth;
  if (/^(package\.json|pyproject\.toml|requirements\.txt|pom\.xml|go\.mod|cargo\.toml|composer\.json)$/.test(name)) return 90 - depth;
  if (/^(index|main|app|server)\.(html?|jsx?|tsx?|py|go|java|rs)$/.test(name)) return 80 - depth;
  if (/\.(html?|css|scss)$/.test(name)) return 60 - depth;
  if (/(^|\/)(tests?|__tests__|spec)\//.test(path) || /\.(test|spec)\./.test(name)) return 30 - depth;
  if (/\.(js|jsx|mjs|ts|tsx|vue|svelte|py|java|go|rs|rb|php|cs|sql|prisma)$/.test(name)) return 50 - depth;
  return 10 - depth;
}

/** Chooses the files to read: readable source in useful order, within a total character budget and a per-file cap. */
export function chooseFiles(tree: ReadonlyArray<FileEntry>, budgetChars: number, perFileChars = 12_000, maxFiles = 40): FileEntry[] {
  const usable = tree.filter((f) => !SKIP_DIRS.test(f.path) && !SKIP_FILES.test(f.path) && !BINARY.test(f.path) && SOURCE.test(f.path) && f.size > 0 && f.size <= 200_000);
  usable.sort((a, b) => priority(b.path) - priority(a.path) || a.size - b.size || a.path.localeCompare(b.path));
  const chosen: FileEntry[] = [];
  let used = 0;
  for (const file of usable) {
    if (chosen.length >= maxFiles) break;
    const cost = Math.min(file.size, perFileChars);
    if (used + cost > budgetChars) continue;
    chosen.push(file); used += cost;
  }
  return chosen;
}

export type RepoDigest = {
  repo: RepoRef; defaultBranch: string; sizeKb: number; fork: boolean; commits: number; commitsCapped: boolean; activeDays: number; firstCommit: string | null; lastCommit: string | null;
  tree: string[]; files: Array<{ path: string; text: string; cut: boolean }>; treeTruncated: boolean;
};

export type GitHubLimits = { maxRepoKb: number; budgetChars: number; timeoutMs?: number };

export class GitHub {
  constructor(private options: { token?: string; fetchImpl?: typeof fetch } = {}) {}
  private get fetcher() { return this.options.fetchImpl ?? fetch; }

  private async get(url: string, accept: string, timeoutMs: number): Promise<Response> {
    const host = new URL(url).hostname;
    if (host !== "api.github.com" && host !== "raw.githubusercontent.com") throw new RepoError("GITHUB_UNAVAILABLE", "Unexpected host");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await this.fetcher(url, { headers: { Accept: accept, "User-Agent": "roadmap-review", ...(this.options.token && host === "api.github.com" ? { Authorization: `Bearer ${this.options.token}` } : {}) }, signal: controller.signal, redirect: "error" });
      if (response.status === 404) throw new RepoError("REPO_NOT_FOUND", "Repository not found, or it is private");
      if (response.status === 403 || response.status === 429) throw new RepoError("GITHUB_RATE_LIMIT", "GitHub is limiting requests right now. Try again later");
      if (!response.ok) throw new RepoError("GITHUB_UNAVAILABLE", "GitHub could not be reached");
      return response;
    } catch (error) {
      if (error instanceof RepoError) throw error;
      throw new RepoError("GITHUB_UNAVAILABLE", "GitHub could not be reached");
    } finally { clearTimeout(timer); }
  }

  /** Reads the repository facts, a list of its files and the text of the most useful ones. */
  async read(repo: RepoRef, limits: GitHubLimits): Promise<RepoDigest> {
    const timeout = limits.timeoutMs ?? 15_000;
    const api = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`;
    const meta = await (await this.get(api, "application/vnd.github+json", timeout)).json() as { private?: boolean; size?: number; default_branch?: string; fork?: boolean };
    if (meta.private) throw new RepoError("REPO_NOT_FOUND", "Repository not found, or it is private");
    const sizeKb = Number(meta.size ?? 0);
    if (sizeKb > limits.maxRepoKb) throw new RepoError("REPO_TOO_LARGE", "This repository is too large to review");
    const branch = String(meta.default_branch || "main");

    const [commitsResponse, treeResponse] = await Promise.all([
      this.get(`${api}/commits?per_page=30`, "application/vnd.github+json", timeout),
      this.get(`${api}/git/trees/${encodeURIComponent(branch)}?recursive=1`, "application/vnd.github+json", timeout).catch((error) => { if (error instanceof RepoError && error.code === "REPO_NOT_FOUND") throw new RepoError("REPO_EMPTY", "This repository has no files yet"); throw error; })
    ]);
    const commitList = (await commitsResponse.json()) as Array<{ commit?: { author?: { date?: string } } }>;
    const dates = commitList.map((c) => c.commit?.author?.date).filter((d): d is string => !!d).sort();
    const tree = (await treeResponse.json()) as { tree?: Array<{ path: string; type: string; size?: number }>; truncated?: boolean };
    const entries = (tree.tree ?? []).filter((e) => e.type === "blob").map((e) => ({ path: e.path, size: e.size ?? 0 }));
    if (!entries.length) throw new RepoError("REPO_EMPTY", "This repository has no files yet");

    const picked = chooseFiles(entries, limits.budgetChars);
    const raw = `https://raw.githubusercontent.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/${encodeURIComponent(branch)}/`;
    const files: RepoDigest["files"] = [];
    let used = 0;
    for (const file of picked) {
      if (used >= limits.budgetChars) break;
      try {
        const text = await (await this.get(raw + file.path.split("/").map(encodeURIComponent).join("/"), "text/plain", timeout)).text();
        if (text.includes("\0")) continue; // not text after all
        const room = Math.min(12_000, limits.budgetChars - used);
        files.push({ path: file.path, text: text.slice(0, room), cut: text.length > room });
        used += Math.min(text.length, room);
      } catch (error) {
        if (error instanceof RepoError && error.code === "GITHUB_RATE_LIMIT") throw error;
        // one unreadable file does not end the review
      }
    }
    if (!files.length) throw new RepoError("REPO_EMPTY", "No readable source files were found in this repository");
    return {
      repo, defaultBranch: branch, sizeKb, fork: !!meta.fork, commits: commitList.length, commitsCapped: commitList.length >= 30,
      activeDays: new Set(dates.map((d) => d.slice(0, 10))).size, firstCommit: dates[0] ?? null, lastCommit: dates.at(-1) ?? null,
      tree: entries.map((e) => e.path).filter((p) => !SKIP_DIRS.test(p) && !SKIP_FILES.test(p) && !BINARY.test(p)).slice(0, 300), files, treeTruncated: !!tree.truncated
    };
  }
}
