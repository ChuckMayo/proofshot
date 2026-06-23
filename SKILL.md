---
name: proofshot
description: "Host UI-proof screenshots on an orphan `ci-proofs` git branch and embed them in a PR or comment, using only gh + a PAT (no browser session, no PNGs committed to code branches). Use whenever an agent needs to attach before/after visual proof to a pull request or comment."
trigger: /proofshot
---

# /proofshot

Attach screenshot proof to a PR or comment **without** committing PNGs to a code branch and **without** a logged-in browser. Pure `gh`/PAT, so it works in any headless agent.

## Why this exists

Agents and CI run in fresh/headless contexts with **no GitHub web session**, so the
drag-drop attachment upload (which needs a session cookie) is unusable, and committing
PNGs into feature branches pollutes the code PR's diff and history. The fix: host the
image on a **dedicated orphan branch** (`ci-proofs`) — never merged, never in any code
PR's diff — and embed a **SHA-pinned raw URL**.

## The convention

- **The durable asset is the test, not the screenshot.** Prefer a repeatable, assertive
  spec that screenshots as a *side effect* over a standalone screenshot-only script.
- **Screenshots are artifacts, not commits.** Capture into a gitignored dir
  (`test-results/`, `*.proof.png`). Never `git add` them on a code branch.
- Upload the artifact with this skill; embed the returned URL in the PR.

## Usage

`proofshot.sh` ships in this skill directory. Call it by path, or symlink it onto PATH
as `proofshot`. It auto-detects the repo from the cwd; pass `--repo` to override.

```bash
PS=~/.claude/skills/proofshot/proofshot.sh

# 1) Upload a captured PNG → prints a SHA-pinned raw URL (appends to ci-proofs).
before=$("$PS" upload test-results/before.png --dest proof/pr-42/before.png)
after=$( "$PS" upload test-results/after.png  --dest proof/pr-42/after.png)

# 2) Embed both into the PR description (idempotent — re-runs replace the block).
"$PS" embed 42 "Before=$before" "After=$after"

# …or post as a comment instead of editing the body:
"$PS" embed 42 --comment "Live preview=$after"
```

Flags: `--repo OWNER/NAME`, `--dest path/in/branch.png` (upload); `--repo`, `--title`,
`--comment` (embed). Env: `PROOFSHOT_BRANCH` (default `ci-proofs`), `PROOFSHOT_DRYRUN=1`
(print, don't mutate).

## How it works (and why URLs never rot)

`upload` does blob → tree → commit → ref entirely through `gh api` (PAT only). It
**appends** each new image onto the current `ci-proofs` tip (parent chain), so every URL
it has ever printed stays reachable forever (no orphaned blobs to be GC'd). The embed URL
is pinned to the commit SHA, so it never changes even as the branch grows. Concurrent
uploads retry on a fast-forward conflict instead of failing.

`embed` wraps the images in `<!-- proofshot:start -->…<!-- proofshot:end -->` markers and
replaces that block on re-run, so repeated runs don't duplicate.

## Private-repo caveat

The raw URL renders inline for **signed-in repo members** (a headless `curl` of the
web-raw URL returns HTML, not the image — the same browser-session gating that kills
drag-drop attachments). Reviewers are members, so they see it. It only moves the bytes
out of the code repo's history. On public repos the URL is world-readable.

## Maintenance

`ci-proofs` accumulates. Prune it occasionally — it's safe to rewrite, since no code
depends on it; just re-host anything still referenced by an open PR.
