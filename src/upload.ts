import { readFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { basename } from "node:path";
import {
  createBlob,
  createCommit,
  createRef,
  createTree,
  readRef,
  readTree,
  updateRef,
} from "./github.js";
import { resolveRepo } from "./repo.js";
import { die, sleep } from "./util.js";

export const branchName = (): string => process.env.PROOFSHOT_BRANCH || "ci-proofs";

/** The SHA-pinned raw URL. Shape is part of the public contract. */
export function uploadUrl(repo: string, commitSha: string, dest: string): string {
  return `https://github.com/${repo}/raw/${commitSha}/${dest}`;
}

interface AppendOpts {
  attempts?: number;
  sleepMs?: number;
}

/**
 * Append an already-created blob onto `branch` as `dest`, retrying the whole
 * read-tip → tree → commit → ref sequence on ANY failure: a concurrent upload
 * advances the ref (the fast-forward-only PATCH 422s) or a transient API error
 * would otherwise sink an already-successful evidence run. If the branch is
 * absent we create it as an orphan (no base tree, no parent). Dies after
 * `attempts` failures. Returns the new commit SHA.
 */
export async function appendBlobToBranch(
  repo: string,
  branch: string,
  dest: string,
  blobSha: string,
  opts: AppendOpts = {},
): Promise<string> {
  const attempts = opts.attempts ?? 5;
  const sleepMs = opts.sleepMs ?? 1000;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const tip = await readRef(repo, branch);
      let parents: string[];
      let baseTree: string | undefined;
      if (tip) {
        baseTree = await readTree(repo, tip);
        parents = [tip];
      } else {
        baseTree = undefined;
        parents = [];
      }
      const treeSha = await createTree(repo, { baseTree, path: dest, sha: blobSha });
      const commitSha = await createCommit(repo, {
        message: `proof: ${dest}`,
        tree: treeSha,
        parents,
      });
      if (parents.length === 0) {
        await createRef(repo, branch, commitSha);
      } else {
        await updateRef(repo, branch, commitSha);
      }
      return commitSha;
    } catch (err) {
      lastErr = err;
      if (attempt < attempts) await sleep(sleepMs);
    }
  }
  const reason = lastErr instanceof Error ? `: ${lastErr.message}` : "";
  throw new Error(
    `upload: failed to update ${branch} after ${attempts} attempts (concurrent updates or API errors?)${reason}`,
  );
}

/** Run `proofshot upload <png> [--repo R] [--dest path]`. */
export async function cmdUpload(args: string[]): Promise<void> {
  const png = args[0];
  if (!png || !existsSync(png)) die("upload: pass an existing PNG path");

  let repo = "";
  let dest = "";
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === "--repo") repo = args[++i] ?? "";
    else if (a === "--dest") dest = args[++i] ?? "";
    else die(`upload: unknown arg '${a}'`);
  }

  repo = resolveRepo(repo);
  if (!dest) dest = `proof/${basename(png)}`;
  const branch = branchName();

  if (process.env.PROOFSHOT_DRYRUN === "1") {
    console.log(
      `[dry-run] would upload ${png} to ${repo}:${dest} on branch ${branch} (no GitHub mutation)`,
    );
    return;
  }

  // The blob is content-addressed, so create it once regardless of retries.
  const blobSha = await createBlob(repo, readFileSync(png).toString("base64"));
  const commitSha = await appendBlobToBranch(repo, branch, dest, blobSha);
  console.log(uploadUrl(repo, commitSha, dest));
}
