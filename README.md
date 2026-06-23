# proofshot

Attach before/after screenshot evidence to your pull requests **without committing a single image to your code history** — and without a logged-in browser. Pure `gh` + a PAT, so it works in CI and headless agents.

Screenshots are the fastest way to review a UI change, but the usual ways to attach them all hurt:

- **Committing PNGs** bloats your diff and lives in git history forever.
- **Drag-and-drop attachments** need a logged-in browser session — useless in CI or for an agent.
- **External image hosts** rot and add a dependency you don't control.

proofshot hosts each image on a dedicated **orphan `ci-proofs` branch** — never merged, never in any code PR's diff — and gives you a **SHA-pinned raw URL** to embed in the PR body or a comment. The bytes leave your code history; the proof stays in the PR.

## Requirements

- [`gh`](https://cli.github.com/) (authenticated with `contents:write` on the repo)
- [`jq`](https://jqlang.github.io/jq/)
- `bash`

## Install

```bash
git clone https://github.com/chuckmayo/proofshot.git
ln -s "$PWD/proofshot/proofshot.sh" ~/.local/bin/proofshot   # or anywhere on PATH
```

Or use it as a [Claude Code](https://claude.com/claude-code) skill by dropping the directory at `~/.claude/skills/proofshot/` — the included `SKILL.md` registers `/proofshot`.

## Usage

```bash
# 1) Upload a captured PNG → prints a SHA-pinned raw URL (auto-detects the repo from cwd).
before=$(proofshot upload test-results/hero-before.png --dest proof/pr-42/before.png)
after=$( proofshot upload test-results/hero-after.png  --dest proof/pr-42/after.png)

# 2) Embed both into PR #42's description (idempotent — re-runs replace the block).
proofshot embed 42 "Before=$before" "After=$after"

# …or post them as a comment instead of editing the body:
proofshot embed 42 --comment "Live preview=$after"
```

**Flags** — `upload`: `--repo OWNER/NAME`, `--dest path/in/branch.png`. `embed`: `--repo`, `--title`, `--comment`.
**Env** — `PROOFSHOT_BRANCH` (default `ci-proofs`), `PROOFSHOT_DRYRUN=1` (print, don't mutate anything).

## How it works

`upload` builds blob → tree → commit → ref entirely through `gh api` (PAT only — no clone, no browser). It **appends** each image onto the current `ci-proofs` tip via a parent chain, so every URL it has ever printed stays reachable forever, and the URL is pinned to the commit SHA so it never changes as the branch grows. Concurrent uploads retry on a fast-forward conflict rather than failing.

`embed` wraps the images between `<!-- proofshot:start -->` / `<!-- proofshot:end -->` markers and replaces that block on re-run, so repeated runs never duplicate the proof.

## Private repos

On a private repo, the raw URL renders inline for **signed-in repo members**. A headless `curl` of it returns HTML, not the image — that's GitHub's session gating on private content, not a bug. Your reviewers are members, so they see it. On public repos the URL is world-readable.

## Pruning

`ci-proofs` accumulates over time. It's disposable — no code depends on it — so you can delete or rewrite it anytime and re-host anything still referenced by an open PR:

```bash
gh api -X DELETE repos/OWNER/NAME/git/refs/heads/ci-proofs
```

_(A `prune` subcommand is on the roadmap.)_

## License

MIT © 2026 Charlie Helman
