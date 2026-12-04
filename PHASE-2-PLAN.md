# proofshot Phase 2 — packaging & distribution (implementation plan)

Status: **planned, not started.** Phase 1 (the zero-dep Node CLI) is shipped, reviewed, and on `main`. This plan turns that CLI into something other repos and harnesses *depend on* instead of copy. Execute top-to-bottom; tasks are ordered so the published package already contains everything before anyone can install it.

Definition of done (Phase 2): `npx @chuckmayo/proofshot upload|embed|prune` works from a clean machine with no `gh`/`jq`; the tool is installable as a Claude Code plugin from this repo's own marketplace; `prune` exists and is documented; the README no longer claims `gh`/`jq` are required; full test suite green.

---

## Open decisions (resolve before/while executing)

### D1 — npm package name (BLOCKING, pick first) ⚠️
`proofshot` is **already taken** on npm (`proofshot@1.6.0`, unrelated, MIT, 3 deps). So `npx proofshot` would run *someone else's* package — the Phase-1 PLAN's "`npx proofshot` is the universal entry point" premise is dead as written.

Options:
- **A (recommended): scoped `@chuckmayo/proofshot`.** Free under the user's scope, keeps the brand. Entry point becomes `npx @chuckmayo/proofshot`; the installed binary is still named `proofshot` (so `proofshot …` works after `npm i -g` or inside the Claude plugin). Cost: the `npx` form is longer. Requires `publishConfig.access: "public"` (scoped packages default to restricted).
- **B: new unscoped name** (e.g. `proofshot-cli`, `prshot`, `ci-proofshot`, `proofpr`). Cleaner `npx <name>`, but abandons the exact "proofshot" brand in the command and needs an availability check.
- C: chase the existing `proofshot` owner — not worth it.

This plan is written assuming **A**. Every command example below uses `@chuckmayo/proofshot`. If we pick B, find/replace the name and add no `publishConfig`. **This is the one call to confirm with the user before publishing — it's hard to undo after the first publish.**

### D2 — publish mechanism
- **First publish: manual.** User runs `npm login` then `npm publish --access public`. I cannot publish (needs the user's npm credentials + 2FA).
- **Fast-follow: `release.yml` GitHub Action** (tag `v*` → build → test → `npm publish --provenance --access public`) using an `NPM_TOKEN` repo secret + `id-token: write`. Provenance gives supply-chain attestation for a public package. Recommend doing this right after the first manual publish.

### D3 — `prune` scope
- **Recommended: simple branch delete** (`DELETE /git/refs/heads/<branch>`), with `PROOFSHOT_DRYRUN` support and a loud warning that it invalidates every URL proofshot ever printed. 404 (already gone) is treated as success.
- Future enhancement (not Phase 2): a `--keep-referenced` mode that scans open PRs for proofshot URLs and re-hosts those before deleting. Log it as a known limitation; don't build it now.

### D4 — what ships in the npm tarball
Currently `files: ["dist"]`. tsconfig emits declarations + sourcemaps that reference `../src`. **Recommend `files: ["dist", "src"]`** so sourcemaps resolve for anyone debugging; the package stays tiny. Verify with `npm pack --dry-run` (expect: `dist/**`, `src/**`, `package.json`, `README.md`, `LICENSE` — and nothing else, no `test/`, no `node_modules`).

### D5 — SKILL.md location vs. the legacy personal-skill layout
Plugin skills live at `skills/<name>/SKILL.md`. The repo currently has a **root** `SKILL.md` (the `~/.claude/skills/proofshot/` personal-skill format that calls `proofshot.sh` by path). For Phase 2:
- Create `skills/proofshot/SKILL.md` as the canonical skill, body = "run `npx @chuckmayo/proofshot …`" (no `trigger:` field; `description` required).
- Reduce the root `SKILL.md` to a thin pointer (or delete it) to avoid two drifting copies. `proofshot.sh` **stays** until Phase 3 (it's still the oracle and still vendored in Vibery/CAS).

---

## Tasks (in execution order)

### T1 — `prune` subcommand (code + tests). Do this BEFORE first publish.
Land `prune` first so v0.1.0 ships complete.
- `src/github.ts`: add `deleteRef(repo, branch)` → `DELETE git/refs/heads/<branch>`; swallow 404 (already absent) as success.
- `src/prune.ts`: `cmdPrune(args)` — parse `[--repo R] [--branch B]`; resolve repo; branch = `--branch` or `PROOFSHOT_BRANCH` or `ci-proofs`; `PROOFSHOT_DRYRUN=1` → print `[dry-run] would delete branch <b> on <repo> …` and return; else delete + print confirmation. Reuse the existing `resolveRepo`/`branchName` helpers.
- `src/cli.ts`: add `prune` to dispatch + help text + the header comment.
- `test/prune.test.ts` (fetch-mocked): (a) deletes the correct ref, (b) dry-run prints and makes **no** fetch call, (c) 404 from GitHub resolves as success not throw.
- Acceptance: `npm test` green; `PROOFSHOT_DRYRUN=1 node dist/cli.js prune --repo o/r` prints the right line.

### T2 — npm publishability (package.json hardening)
- Rename `name` → `@chuckmayo/proofshot` (per D1); add `publishConfig: { "access": "public" }`.
- Add `repository` (`{type:"git", url:"git+https://github.com/ChuckMayo/proofshot.git"}`), `bugs`, `homepage`. Keep `keywords`, `license`, `engines.node >=18`.
- `files: ["dist", "src"]` (D4). Confirm `prepublishOnly: "npm run build"` (already present) so a fresh `dist/` is always built.
- `npm pack --dry-run` → inspect tarball contents (the acceptance gate for "nothing leaks").
- **Manual step (user):** `npm login` → `npm publish --access public`.
- Acceptance: from an empty temp dir, `npx @chuckmayo/proofshot --help` prints help; `PROOFSHOT_DRYRUN=1 npx @chuckmayo/proofshot upload some.png --repo o/r` dry-runs. (Run after the user publishes.)

### T3 — Claude Code plugin + self-hosted marketplace
- `.claude-plugin/plugin.json`: `{ name:"proofshot", description, version:"0.1.0", author:{name:"ChuckMayo"}, homepage, repository, license:"MIT", keywords }`. (Only `name` is strictly required; set `version` so updates are deliberate, not per-commit.)
- `.claude-plugin/marketplace.json`: `{ name:"proofshot", owner:{name:"ChuckMayo"}, plugins:[{ name:"proofshot", source:"./", description }] }`.
- `skills/proofshot/SKILL.md`: `description` frontmatter only; body documents `npx @chuckmayo/proofshot upload|embed|prune`, the artifact-not-commit convention, and the token (`GITHUB_TOKEN`/`GH_TOKEN`, `gh auth token`). No `trigger:`.
- Resolve D5 (thin root SKILL.md pointer or delete).
- Acceptance (manual, in a scratch Claude session): `/plugin marketplace add ChuckMayo/proofshot` → `/plugin install proofshot@proofshot` → the `proofshot` skill is listed and its instructions say to call `npx @chuckmayo/proofshot`.

### T4 — README + docs truthful for the Node era
- **Requirements:** drop the `gh` + `jq` + `bash` hard requirement. New: Node ≥18 (global `fetch`); a token in `GITHUB_TOKEN`/`GH_TOKEN` (mention `export GITHUB_TOKEN=$(gh auth token)` as the easy path; `gh` optional, only to mint a token).
- **Install:** `npx @chuckmayo/proofshot …` (no install), `npm i -g @chuckmayo/proofshot` (global `proofshot`), or the Claude plugin flow from T3.
- **Usage:** swap examples to `npx @chuckmayo/proofshot` / `proofshot`.
- **Pruning:** replace the "(prune is on the roadmap)" note with real `proofshot prune` docs + the URL-invalidation warning.
- Acceptance: README has zero "requires gh/jq" claims; every command is copy-pasteable.

### T5 — CI + release workflow (recommended, can trail T2)
- `.github/workflows/ci.yml`: on push/PR, matrix Node 18/20/22, `npm ci` → `npm run build` → `npm test` (smoke stays gated off — no secrets in CI). Public-repo hygiene + proves the cross-platform claim.
- `.github/workflows/release.yml`: on tag `v*`, build + test + `npm publish --provenance --access public` (needs `NPM_TOKEN` secret, `permissions: id-token: write`).
- Acceptance: CI green on the next push; a `v0.1.1` tag publishes cleanly (once the secret exists).

### T6 — other harnesses (optional, thin)
- A Codex skill md and/or a Cursor rule file that just say "run `npx @chuckmayo/proofshot …`". Keep them one-screen each. Defer if time-boxed; the npm package + Claude plugin already cover the main surfaces. (An MCP wrapper is explicitly out of scope — overkill per the Phase-1 PLAN.)

---

## Sequencing & branch strategy
`T1 (prune) → T4 (README, partial) → T2 (publish) → T3 (plugin) → T5 (CI/release) → T6 (optional)`.
Do all code work (T1) on a `phase-2` branch, PR into `main`, then publish from `main`. Reason: prune must exist in the published artifact, and the plugin/README must reference a name that's actually live on npm.

## Risks / gotchas
- **Name is the long pole.** Everything downstream (README, plugin docs, marketplace) bakes in the package name. Lock D1 before T2.
- **Publishing needs human npm auth** — not automatable in this session; surface it as a hand-off, or wire T5's CI + `NPM_TOKEN` so future releases are tag-driven.
- **Plugin versioning:** with `version` set in plugin.json, updates only land when it's bumped. Tie the plugin.json bump to the npm version bump so they don't drift.
- **`prune` is destructive** — invalidates all printed URLs. Dry-run default-off but make the warning loud in both `--help` and the README.
- **Private-repo render caveat is unchanged** (SHA-pinned raw URLs render only for signed-in members). Don't re-litigate; it's documented.
