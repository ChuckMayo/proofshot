// Gated live smoke test — opt-in via PROOFSHOT_SMOKE_REPO=owner/repo (the repo
// must be one your GITHUB_TOKEN/GH_TOKEN can write contents to). Mirrors the
// 2026-06-23 Vibery validation: upload a 1x1 PNG to ci-proofs, assert the blob
// is reachable via the API, dry-run embed shows the block referencing the URL,
// then remove the proof from the branch tip (append-only history keeps the
// already-printed SHA-pinned URL valid forever).
//
//   PROOFSHOT_SMOKE_REPO=owner/repo GITHUB_TOKEN=$(gh auth token) npx vitest run test/smoke.test.ts
import { describe, expect, it, vi } from "vitest";
import {
  readRef,
  readTree,
  request,
  updateRef,
  createBlob,
} from "../src/github.js";
import { appendBlobToBranch, branchName, uploadUrl } from "../src/upload.js";
import { cmdEmbed } from "../src/embed.js";

const REPO = process.env.PROOFSHOT_SMOKE_REPO;
const suite = REPO ? describe : describe.skip;

// 1x1 transparent PNG.
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

async function treePaths(repo: string, commitSha: string): Promise<string[]> {
  const treeSha = await readTree(repo, commitSha);
  const tree = await request(repo, `git/trees/${treeSha}?recursive=1`);
  return (tree.tree as Array<{ path: string }>).map((e) => e.path);
}

suite("live smoke (PROOFSHOT_SMOKE_REPO set)", () => {
  it(
    "uploads to ci-proofs, asserts the blob, dry-run embeds, then cleans up",
    async () => {
      const repo = REPO!;
      const branch = branchName();
      const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
      const dest = `proof/smoke/${stamp}.png`;

      // --- upload ---------------------------------------------------------
      const blobSha = await createBlob(repo, PNG_BASE64);
      const commitSha = await appendBlobToBranch(repo, branch, dest, blobSha);
      const url = uploadUrl(repo, commitSha, dest);
      expect(url).toBe(`https://github.com/${repo}/raw/${commitSha}/${dest}`);

      // --- assert the blob is reachable via the API -----------------------
      const blob = await request(repo, `git/blobs/${blobSha}`);
      expect(blob.sha).toBe(blobSha);
      expect((blob.content as string).replace(/\n/g, "")).toBe(PNG_BASE64);

      // tip tree should contain our path after the append
      expect(await treePaths(repo, commitSha)).toContain(dest);

      // --- dry-run embed shows the block referencing the URL --------------
      const logs: string[] = [];
      const spy = vi.spyOn(console, "log").mockImplementation((m?: any) => {
        logs.push(String(m));
      });
      process.env.PROOFSHOT_DRYRUN = "1";
      try {
        await cmdEmbed(["1", `Smoke=${url}`, "--repo", repo, "--title", "Smoke", "--comment"]);
      } finally {
        delete process.env.PROOFSHOT_DRYRUN;
        spy.mockRestore();
      }
      const out = logs.join("\n");
      expect(out).toContain("[dry-run] would comment");
      expect(out).toContain("<!-- proofshot:start -->");
      expect(out).toContain("<!-- proofshot:end -->");
      expect(out).toContain(`![Smoke](${url})`);

      // --- cleanup: remove the proof from tip (history stays intact) ------
      // Rebuild the tip tree from the remaining blobs minus `dest`. (GitHub's
      // sha:null deletion is finicky; a fresh tree of the surviving blobs is
      // deterministic.) The git "empty tree" sha covers the no-blobs case.
      const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
      const tip = await readRef(repo, branch);
      const tipTree = await readTree(repo, tip!);
      const full = await request(repo, `git/trees/${tipTree}?recursive=1`);
      const survivors = (full.tree as Array<{ path: string; mode: string; type: string; sha: string }>)
        .filter((e) => e.type === "blob" && e.path !== dest)
        .map((e) => ({ path: e.path, mode: e.mode, type: "blob", sha: e.sha }));
      let newTree = EMPTY_TREE;
      if (survivors.length > 0) {
        const t = await request(repo, "git/trees", { method: "POST", body: { tree: survivors } });
        newTree = t.sha;
      }
      const cleanup = await request(repo, "git/commits", {
        method: "POST",
        body: { message: `proof cleanup: ${dest}`, tree: newTree, parents: [tip] },
      });
      await updateRef(repo, branch, cleanup.sha);

      // tip no longer has the proof, but the pinned commit (and URL) survive
      expect(await treePaths(repo, cleanup.sha)).not.toContain(dest);
      const pinned = await request(repo, `git/commits/${commitSha}`);
      expect(pinned.sha).toBe(commitSha);
    },
    60_000,
  );
});
