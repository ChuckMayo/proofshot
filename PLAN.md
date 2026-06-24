# proofshot — rewrite & distribution plan

Status: **planned, not started.** This doc is self-contained — a fresh session can execute it without prior context. The working bash CLI (`proofshot.sh`) is the reference implementation and the acceptance oracle; keep it until the rewrite passes the same end-to-end check.

## Why

`proofshot.sh` is a bash CLI depending on `bash`, `gh`, `jq`, `awk`, `sed`, `base64`, `tr` — a Unix-only stack that does not run natively on Windows (needs WSL/Git Bash). It also exists today as ~5 hand-synced copies (the personal skill at `~/.claude/skills/proofshot/`, two vendored copies in Vibery, etc.), so fixes have to be applied multiple times. Both problems share one root: it's distributed as a *script you copy* rather than a *package you depend on*.

**Goal:** one portable, installable artifact that runs identically on Windows/macOS/Linux, in CI, and in any agent harness — and that Vibery/CAS depend on instead of copying.

## Baseline (do not lose)

The hardened bash version (`./proofshot.sh`) is validated working end-to-end in Vibery (2026-06-23): real PNG → hosted on the orphan `ci-proofs` branch → SHA-pinned raw URL → embed (both PR-body and `--comment`). The Node port must reproduce this behavior **byte-compatibly** so existing `ci-proofs` history and already-embedded PRs keep working (same URL shape, same markers).

---

## Phase 1 — the portable CLI (the bulk of the work)

Rewrite `upload` + `embed` as a **zero-dependency TypeScript/JS npm package**. **Node-primary** (Vibery runs Node 22; portable so it also runs under Bun — no Bun-only APIs). Publishable so `npx proofshot …` works everywhere.

### Drop the external binaries
- **No `gh`** → call the GitHub REST API directly with `fetch` and a token from `GITHUB_TOKEN` || `GH_TOKEN` (document: get gh's token via `gh auth token`). Token needs `repo` / contents:write.
- **No `jq`** → native JSON.
- **No `awk`/`sed`/`base64`/`tr`** → native string ops + `Buffer`.
- **Repo auto-detect** (replaces `gh repo view --json nameWithOwner`): parse `git remote get-url origin` → `owner/repo`. Allow `--repo` override.

### Behavior contract to preserve exactly
**`upload <png> [--repo OWNER/NAME] [--dest path/in/branch.png]`**
1. Validate the PNG exists.
2. `repo` = `--repo` or auto-detected; `dest` = `--dest` or `proof/<basename>`.
3. `PROOFSHOT_DRYRUN=1` → print `[dry-run] would upload …` and return **before any mutation**.
4. Create the blob **once** (content-addressed; outside the retry loop).
5. Retry loop (5 attempts, `sleep 1` between): read branch tip; if branch exists use its tree as `base_tree` + parent; else no base/parent; create tree → create commit → create-or-update ref (POST if branch absent, PATCH if present). Retry the whole read→tree→commit→ref sequence on **any** failure (concurrent fast-forward conflict OR transient API error). Die after 5.
6. Print `https://github.com/<repo>/raw/<commitSha>/<dest>`.

**`embed <pr> "Caption=URL" ["Caption2=URL2" …] [--repo] [--title T] [--comment]`**
- Build the block: `<!-- proofshot:start -->` + `## <title>` + per item `**<cap>**` / `![<cap>](<url>)` + `<!-- proofshot:end -->`.
- `--comment` → POST an issue comment (dry-run prints instead).
- Default (body) → GET the PR body; strip any prior block (normalize `\r` first, then remove lines between the markers — this is the idempotency that re-runs depend on); `new = strippedBody + "\n\n" + block`; PATCH the PR body (dry-run prints instead).

**Env:** `PROOFSHOT_BRANCH` (default `ci-proofs`), `PROOFSHOT_DRYRUN=1`. **Markers** must stay exactly `<!-- proofshot:start -->` / `<!-- proofshot:end -->`.

### GitHub REST endpoints to implement
| Purpose | Call |
|---|---|
| read branch tip | `GET /repos/{repo}/git/ref/heads/{branch}` → `.object.sha` |
| read commit's tree | `GET /repos/{repo}/git/commits/{sha}` → `.tree.sha` |
| create blob | `POST /repos/{repo}/git/blobs` `{content:<base64>, encoding:"base64"}` → `.sha` |
| create tree | `POST /repos/{repo}/git/trees` `{base_tree?, tree:[{path,mode:"100644",type:"blob",sha}]}` → `.sha` |
| create commit | `POST /repos/{repo}/git/commits` `{message, tree, parents}` → `.sha` |
| create ref (new branch) | `POST /repos/{repo}/git/refs` `{ref:"refs/heads/<branch>", sha}` |
| update ref | `PATCH /repos/{repo}/git/refs/heads/{branch}` `{sha}` — fast-forward-only; **retry on 422 conflict** |
| read PR body | `GET /repos/{repo}/pulls/{pr}` → `.body` |
| set PR body | `PATCH /repos/{repo}/pulls/{pr}` `{body}` |
| post comment | `POST /repos/{repo}/issues/{pr}/comments` `{body}` |

### Tests (the rewrite is not done until these pass)
- **Unit (fetch-mocked):** the retry loop (fast-forward conflict → retry → succeed; transient intermediate failure → retry → succeed; persistent → fail after 5), and embed idempotency (CRLF body markers still strip; re-embed replaces, never duplicates). Port the logic proven in `scratchpad/proofshot-retry-test.sh`. Note: the bash `set -e`-in-`$()` gotcha that bit the bash version is **N/A in Node** — just use a normal try/catch retry loop.
- **Live smoke (gated, opt-in):** mirror the 2026-06-23 Vibery validation — upload a 1×1 PNG to `ci-proofs`, assert the blob is reachable via API, dry-run embed shows the correct block, then clean up (remove the proof from tip; append-only history keeps old URLs valid).
- Keep `proofshot.sh` in the repo until the Node CLI passes the live smoke against a real repo.

### Structure target
```
proofshot/
├── package.json            # bin: { proofshot: "dist/cli.js" }, type module, engines.node
├── src/{cli,github,upload,embed}.ts
├── test/...
├── proofshot.sh            # keep until Node proven
├── SKILL.md                # see Phase 2
├── README.md  LICENSE  .gitignore
```

---

## Phase 2 — packaging & distribution

- **npm:** publish as `proofshot` (or `@chuckmayo/proofshot`). `npx proofshot …` is then the universal entry point for any harness/CI/OS.
- **Claude plugin:** add `.claude-plugin/plugin.json` (only `name` required) + `skills/proofshot/SKILL.md` whose instructions say "run `npx proofshot …`". Skill name comes from the **directory**, not frontmatter — only `description` is required; **there is no `trigger:` field** (already removed from the scaffold's SKILL.md).
- **Marketplace:** create `.claude-plugin/marketplace.json` in the repo so users do `/plugin marketplace add chuckmayo/proofshot` → `/plugin install proofshot@…`. Optionally submit to the community marketplace (`anthropics/claude-plugins-community`) at platform.claude.com/plugins/submit.
- **`prune` subcommand:** add `proofshot prune` (delete/rewrite the `ci-proofs` branch; it's disposable). Document it in the README (the README currently lists it as roadmap).
- **Other harnesses** (Codex, Cursor, …): thin per-harness skill/rule files that also call `npx proofshot`. (Only build an MCP-server wrapper if you later want zero per-harness wrappers — overkill for now.)

---

## Phase 3 — converge

- Point **Vibery** at the package: replace the vendored `vibery-backend-new/src/skills/bundled/proofshot/references/proofshot.sh` and `.agents/skills/proofshot/references/proofshot.sh` (and the `publish-pr-evidence.mjs` consumer) with a dependency on the npm package / `npx proofshot`. Kills the hand-synced-copies problem.
- Same for **CAS** (`digital-resource-hub-client` uses proofshot on its PRs).
- Update `~/.claude/skills/proofshot/` to track the upstream (it can stay as the local Claude skill, just sourced from the package).

---

## Decisions locked
- **Node-primary, portable to Bun.** Don't depend on Bun-only APIs; publish a standard npm package that runs on both (`npx` and `bunx`). Vibery is Node 22 (`package-lock.json`, no `bun.lockb`).
- **Drop `gh` + `jq`** — direct REST. Removes the two heaviest external deps and is the main cross-platform win.
- Keep URL shape (`/raw/<sha>/<dest>`) and markers identical for backward compatibility.

## Caveats / gotchas
- **Private-repo rendering:** SHA-pinned raw URLs render inline only for signed-in repo members; a headless `curl` gets HTML. Document, don't "fix" — it's GitHub session gating. World-readable on public repos.
- **`ci-proofs` grows unbounded** until `prune` exists — disposable branch, safe to rewrite.
- **Token:** needs `repo` / contents:write. Read from `GITHUB_TOKEN`/`GH_TOKEN`.

## Definition of done (Phase 1)
`npx proofshot upload`/`embed` reproduces the bash behavior, passes the unit + live-smoke tests against a real repo, needs no `gh`/`jq`, and runs on Windows. Then proceed to Phase 2.
