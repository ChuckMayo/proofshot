import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { appendBlobToBranch, uploadUrl } from "../src/upload.js";
import { Call, installFetch, res } from "./helpers.js";

beforeAll(() => {
  process.env.GITHUB_TOKEN = "test-token";
});
afterEach(() => {
  // vi.unstubAllGlobals is reset per-file by config; explicit here for clarity.
});

const REPO = "o/r";
const isRef = (c: Call) => c.method === "GET" && c.path.startsWith("git/ref/heads/");
const isCommitRead = (c: Call) => c.method === "GET" && c.path.startsWith("git/commits/");
const isTree = (c: Call) => c.method === "POST" && c.path === "git/trees";
const isCommit = (c: Call) => c.method === "POST" && c.path === "git/commits";
const isPatchRef = (c: Call) => c.method === "PATCH" && c.path.startsWith("git/refs/heads/");
const isPostRef = (c: Call) => c.method === "POST" && c.path === "git/refs";

describe("uploadUrl", () => {
  it("produces the SHA-pinned raw URL shape", () => {
    expect(uploadUrl("o/r", "abc123", "proof/a.png")).toBe(
      "https://github.com/o/r/raw/abc123/proof/a.png",
    );
  });
});

describe("appendBlobToBranch retry loop", () => {
  it("retries on a fast-forward conflict, then succeeds", async () => {
    let patchCount = 0;
    installFetch((c) => {
      if (isRef(c)) return res(200, { object: { sha: "tip" } });
      if (isCommitRead(c)) return res(200, { tree: { sha: "basetree" } });
      if (isTree(c)) return res(201, { sha: "newtree" });
      if (isCommit(c)) return res(201, { sha: `commit${patchCount}` });
      if (isPatchRef(c)) {
        patchCount++;
        // First PATCH loses the fast-forward race; second wins.
        return patchCount === 1
          ? res(422, { message: "Update is not a fast forward" })
          : res(200, { ref: "refs/heads/ci-proofs" });
      }
      return res(500, { message: "unexpected" });
    });

    const sha = await appendBlobToBranch(REPO, "ci-proofs", "proof/a.png", "blob", {
      sleepMs: 0,
    });
    expect(sha).toBe("commit1"); // commit created on the second (winning) attempt
    expect(patchCount).toBe(2);
  });

  it("retries on a transient intermediate error, then succeeds", async () => {
    let treeCalls = 0;
    installFetch((c) => {
      if (isRef(c)) return res(200, { object: { sha: "tip" } });
      if (isCommitRead(c)) return res(200, { tree: { sha: "basetree" } });
      if (isTree(c)) {
        treeCalls++;
        return treeCalls === 1 ? res(500, { message: "boom" }) : res(201, { sha: "newtree" });
      }
      if (isCommit(c)) return res(201, { sha: "commitOK" });
      if (isPatchRef(c)) return res(200, { ref: "refs/heads/ci-proofs" });
      return res(500, { message: "unexpected" });
    });

    const sha = await appendBlobToBranch(REPO, "ci-proofs", "proof/a.png", "blob", {
      sleepMs: 0,
    });
    expect(sha).toBe("commitOK");
    expect(treeCalls).toBe(2); // failed once, retried once
  });

  it("fails after 5 attempts on persistent error", async () => {
    let refReads = 0;
    installFetch((c) => {
      if (isRef(c)) {
        refReads++;
        return res(200, { object: { sha: "tip" } });
      }
      if (isCommitRead(c)) return res(200, { tree: { sha: "basetree" } });
      if (isTree(c)) return res(500, { message: "always down" });
      return res(500, { message: "unexpected" });
    });

    await expect(
      appendBlobToBranch(REPO, "ci-proofs", "proof/a.png", "blob", { sleepMs: 0 }),
    ).rejects.toThrow(/after 5 attempts/);
    expect(refReads).toBe(5); // one read-tip per attempt
  });

  it("creates an orphan branch when it does not exist (no base_tree, no parent, POST ref)", async () => {
    const { calls } = installFetch((c) => {
      if (isRef(c)) return res(404, { message: "Not Found" });
      if (isTree(c)) return res(201, { sha: "newtree" });
      if (isCommit(c)) return res(201, { sha: "commitOrphan" });
      if (isPostRef(c)) return res(201, { ref: "refs/heads/ci-proofs" });
      return res(500, { message: "unexpected" });
    });

    const sha = await appendBlobToBranch(REPO, "ci-proofs", "proof/a.png", "blobsha", {
      sleepMs: 0,
    });
    expect(sha).toBe("commitOrphan");

    const treeCall = calls.find(isTree)!;
    expect(treeCall.body.base_tree).toBeUndefined();
    expect(treeCall.body.tree).toEqual([
      { path: "proof/a.png", mode: "100644", type: "blob", sha: "blobsha" },
    ]);

    const commitCall = calls.find(isCommit)!;
    expect(commitCall.body.parents).toEqual([]);
    expect(commitCall.body.message).toBe("proof: proof/a.png");

    // orphan path uses POST /git/refs, never PATCH
    expect(calls.some(isPostRef)).toBe(true);
    expect(calls.some(isPatchRef)).toBe(false);
  });

  it("uses base_tree + parent when the branch already exists", async () => {
    const { calls } = installFetch((c) => {
      if (isRef(c)) return res(200, { object: { sha: "tipsha" } });
      if (isCommitRead(c)) return res(200, { tree: { sha: "basetreesha" } });
      if (isTree(c)) return res(201, { sha: "newtree" });
      if (isCommit(c)) return res(201, { sha: "commitAppend" });
      if (isPatchRef(c)) return res(200, { ref: "refs/heads/ci-proofs" });
      return res(500, { message: "unexpected" });
    });

    const sha = await appendBlobToBranch(REPO, "ci-proofs", "proof/b.png", "blob2", {
      sleepMs: 0,
    });
    expect(sha).toBe("commitAppend");

    const treeCall = calls.find(isTree)!;
    expect(treeCall.body.base_tree).toBe("basetreesha");

    const commitCall = calls.find(isCommit)!;
    expect(commitCall.body.parents).toEqual(["tipsha"]);

    // existing branch uses PATCH, never POST /git/refs
    expect(calls.some(isPatchRef)).toBe(true);
    expect(calls.some(isPostRef)).toBe(false);
  });
});
