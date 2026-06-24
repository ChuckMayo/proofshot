// Minimal GitHub REST client built on global `fetch` — no `gh`, no `jq`.
// Every call targets `https://api.github.com/repos/<owner>/<repo>/...`.
// The token comes from GITHUB_TOKEN || GH_TOKEN (get gh's via `gh auth token`).

const API = "https://api.github.com";

/** Resolve the API token, preferring GITHUB_TOKEN then GH_TOKEN. */
export function token(): string {
  const t = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!t) {
    throw new Error(
      "no GitHub token: set GITHUB_TOKEN or GH_TOKEN (e.g. export GITHUB_TOKEN=$(gh auth token))",
    );
  }
  return t;
}

/** An error carrying the HTTP status so callers can branch on e.g. 404. */
export class GitHubError extends Error {
  status: number;
  body: string;
  constructor(status: number, method: string, path: string, body: string) {
    super(`GitHub API ${status} on ${method} ${path}: ${body}`);
    this.name = "GitHubError";
    this.status = status;
    this.body = body;
  }
}

interface RequestInitLite {
  method?: string;
  body?: unknown;
}

/**
 * Issue a request against `/repos/{repo}/{path}` and return parsed JSON.
 * Throws GitHubError on any non-2xx response.
 */
export async function request(
  repo: string,
  path: string,
  init: RequestInitLite = {},
): Promise<any> {
  const method = init.method ?? "GET";
  const hasBody = init.body !== undefined;
  const res = await fetch(`${API}/repos/${repo}/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token()}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "proofshot",
      ...(hasBody ? { "Content-Type": "application/json" } : {}),
    },
    body: hasBody ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new GitHubError(res.status, method, path, text);
  }
  return text ? JSON.parse(text) : null;
}

// --- Git data + PR endpoints (see PLAN.md "GitHub REST endpoints") ---------

/** Branch tip commit SHA, or null when the branch does not exist (404). */
export async function readRef(repo: string, branch: string): Promise<string | null> {
  try {
    const data = await request(repo, `git/ref/heads/${branch}`);
    return data.object.sha as string;
  } catch (err) {
    if (err instanceof GitHubError && err.status === 404) return null;
    throw err;
  }
}

/** The tree SHA of a given commit. */
export async function readTree(repo: string, commitSha: string): Promise<string> {
  const data = await request(repo, `git/commits/${commitSha}`);
  return data.tree.sha as string;
}

/** Create a content-addressed blob from base64 bytes; returns its SHA. */
export async function createBlob(repo: string, base64: string): Promise<string> {
  const data = await request(repo, "git/blobs", {
    method: "POST",
    body: { content: base64, encoding: "base64" },
  });
  return data.sha as string;
}

/**
 * Create a tree containing a single 100644 blob at `path`. When `baseTree`
 * is provided the new tree is layered on top of it (append semantics).
 */
export async function createTree(
  repo: string,
  opts: { baseTree?: string; path: string; sha: string },
): Promise<string> {
  const body: Record<string, unknown> = {
    tree: [{ path: opts.path, mode: "100644", type: "blob", sha: opts.sha }],
  };
  if (opts.baseTree) body.base_tree = opts.baseTree;
  const data = await request(repo, "git/trees", { method: "POST", body });
  return data.sha as string;
}

/** Create a commit; returns its SHA. */
export async function createCommit(
  repo: string,
  opts: { message: string; tree: string; parents: string[] },
): Promise<string> {
  const data = await request(repo, "git/commits", {
    method: "POST",
    body: { message: opts.message, tree: opts.tree, parents: opts.parents },
  });
  return data.sha as string;
}

/** Create a new branch ref pointing at `sha`. */
export async function createRef(repo: string, branch: string, sha: string): Promise<void> {
  await request(repo, "git/refs", {
    method: "POST",
    body: { ref: `refs/heads/${branch}`, sha },
  });
}

/** Fast-forward-update an existing branch ref to `sha`. */
export async function updateRef(repo: string, branch: string, sha: string): Promise<void> {
  await request(repo, `git/refs/heads/${branch}`, { method: "PATCH", body: { sha } });
}

/** Read a PR body (may be null when the PR has no description). */
export async function getPullBody(repo: string, pr: string): Promise<string | null> {
  const data = await request(repo, `pulls/${pr}`);
  return (data.body ?? null) as string | null;
}

/** Replace a PR body. */
export async function setPullBody(repo: string, pr: string, body: string): Promise<void> {
  await request(repo, `pulls/${pr}`, { method: "PATCH", body: { body } });
}

/** Post an issue/PR comment. */
export async function postComment(repo: string, pr: string, body: string): Promise<void> {
  await request(repo, `issues/${pr}/comments`, { method: "POST", body: { body } });
}
