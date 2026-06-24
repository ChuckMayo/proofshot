import { execFileSync } from "node:child_process";
import { die } from "./util.js";

/** Read `git remote get-url origin` in the cwd, or null if it fails. */
export function gitRemoteUrl(): string | null {
  try {
    return execFileSync("git", ["remote", "get-url", "origin"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

/**
 * Parse a git remote URL into `owner/repo`. Handles scp-style SSH
 * (`git@github.com:owner/repo.git`), `ssh://`, and `https://` (with or
 * without an embedded token or a trailing `.git`). Returns null if it
 * cannot find two path segments.
 */
export function parseRepo(url: string): string | null {
  let s = url.trim();
  const scp = s.match(/^[^@/]+@[^:/]+:(.+)$/); // git@host:path (no scheme)
  if (scp) {
    s = scp[1];
  } else {
    s = s.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, ""); // strip scheme://
    const slash = s.indexOf("/");
    if (slash < 0) return null;
    s = s.slice(slash + 1); // drop [user@]host[:port]
  }
  s = s.replace(/\/+$/, "").replace(/\.git$/, ""); // trailing slash first, then .git/
  const parts = s.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
}

/** The `--repo` override if given, else auto-detect from origin (or die). */
export function resolveRepo(override?: string): string {
  if (override) return override;
  const url = gitRemoteUrl();
  const repo = url ? parseRepo(url) : null;
  if (!repo) {
    die("could not detect repo from git remote 'origin'; pass --repo OWNER/NAME");
  }
  return repo;
}
