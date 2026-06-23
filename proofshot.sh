#!/usr/bin/env bash
#
# proofshot — host UI-proof screenshots on an orphan `ci-proofs` branch and embed
# them in PRs/comments. PAT-only (gh + jq); NO browser session, NO PNGs committed
# to code branches. Renders inline for signed-in members of the repo.
#
#   proofshot upload <png> [--repo OWNER/NAME] [--dest path/in/branch.png]
#       → appends the PNG to the ci-proofs branch and prints a SHA-pinned raw URL.
#         Appends (parent chain) so every URL it ever printed stays valid forever.
#
#   proofshot embed <pr> "Caption=URL" ["Caption2=URL2" ...] [--repo R] [--comment] [--title T]
#       → idempotently writes a proof block (between markers) into the PR body,
#         or posts/updates a comment with --comment.
#
# Env: PROOFSHOT_BRANCH (default ci-proofs), PROOFSHOT_DRYRUN=1 (print, don't mutate).
set -euo pipefail

BRANCH="${PROOFSHOT_BRANCH:-ci-proofs}"
MARK_START="<!-- proofshot:start -->"
MARK_END="<!-- proofshot:end -->"

die(){ echo "proofshot: $*" >&2; exit 1; }
command -v gh >/dev/null || die "missing dependency: gh"
command -v jq >/dev/null || die "missing dependency: jq"

repo_slug(){ if [ -n "${1:-}" ]; then echo "$1"; else gh repo view --json nameWithOwner --jq .nameWithOwner; fi; }

cmd_upload(){
  local png="${1:-}"; shift || true
  [ -n "$png" ] && [ -f "$png" ] || die "upload: pass an existing PNG path"
  local repo="" dest="" name; name="$(basename "$png")"
  while [ $# -gt 0 ]; do case "$1" in
    --repo) repo="$2"; shift 2;;
    --dest) dest="$2"; shift 2;;
    *) die "upload: unknown arg '$1'";;
  esac; done
  repo="$(repo_slug "$repo")"
  [ -n "$dest" ] || dest="proof/$name"

  if [ "${PROOFSHOT_DRYRUN:-0}" = 1 ]; then
    echo "[dry-run] would upload $png to $repo:$dest on branch $BRANCH (no GitHub mutation)"
    return
  fi

  # The proof blob is content-addressed, so create it once regardless of retries.
  local blob
  blob=$(base64 < "$png" | tr -d '\n' | jq -Rs '{content:.,encoding:"base64"}' \
    | gh api "repos/$repo/git/blobs" --method POST --input - --jq .sha)

  # Append the blob onto $BRANCH, retrying the read-tip → tree → commit →
  # ref-update sequence on any failure: a concurrent upload advances the ref
  # (fast-forward-only) or a transient API error would otherwise fail an
  # already-successful evidence run. Each step is guarded explicitly with
  # `|| { sleep 1; continue; }` rather than `set -e`, which is disabled inside
  # the `$(...)`/if-test contexts these commands run in.
  local attempt base_commit base_tree parents treebody tree commit ok=0
  for attempt in 1 2 3 4 5; do
    if base_commit=$(gh api "repos/$repo/git/ref/heads/$BRANCH" --jq .object.sha 2>/dev/null); then
      base_tree=$(gh api "repos/$repo/git/commits/$base_commit" --jq .tree.sha) || { sleep 1; continue; }
      parents=$(jq -n --arg c "$base_commit" '[$c]')
      treebody=$(jq -n --arg bt "$base_tree" --arg p "$dest" --arg s "$blob" \
        '{base_tree:$bt,tree:[{path:$p,mode:"100644",type:"blob",sha:$s}]}')
    else
      parents='[]'
      treebody=$(jq -n --arg p "$dest" --arg s "$blob" \
        '{tree:[{path:$p,mode:"100644",type:"blob",sha:$s}]}')
    fi
    tree=$(printf '%s' "$treebody" | gh api "repos/$repo/git/trees" --method POST --input - --jq .sha) || { sleep 1; continue; }
    commit=$(jq -n --arg m "proof: $dest" --arg t "$tree" --argjson par "$parents" \
      '{message:$m,tree:$t,parents:$par}' \
      | gh api "repos/$repo/git/commits" --method POST --input - --jq .sha) || { sleep 1; continue; }
    if [ "$parents" = '[]' ]; then
      if gh api "repos/$repo/git/refs" --method POST -f ref="refs/heads/$BRANCH" -f sha="$commit" >/dev/null 2>&1; then ok=1; break; fi
    else
      if gh api "repos/$repo/git/refs/heads/$BRANCH" --method PATCH -f sha="$commit" >/dev/null 2>&1; then ok=1; break; fi
    fi
    sleep 1
  done
  if [ "$ok" != 1 ]; then
    die "upload: failed to update $BRANCH after $attempt attempts (concurrent updates or API errors?)"
  fi
  echo "https://github.com/$repo/raw/$commit/$dest"
}

cmd_embed(){
  local pr="${1:-}"; shift || true
  [ -n "$pr" ] || die "embed: pass a PR number"
  local repo="" title="Proof" comment=0; local -a items=()
  while [ $# -gt 0 ]; do case "$1" in
    --repo) repo="$2"; shift 2;;
    --title) title="$2"; shift 2;;
    --comment) comment=1; shift;;
    *) items+=("$1"); shift;;
  esac; done
  [ "${#items[@]}" -gt 0 ] || die "embed: pass at least one \"Caption=URL\""
  repo="$(repo_slug "$repo")"

  local block; block="${MARK_START}"$'\n'"## ${title}"$'\n'
  local it cap url
  for it in "${items[@]}"; do
    cap="${it%%=*}"; url="${it#*=}"
    block+=$'\n'"**${cap}**"$'\n'"![${cap}](${url})"$'\n'
  done
  block+="${MARK_END}"

  if [ "$comment" = 1 ]; then
    if [ "${PROOFSHOT_DRYRUN:-0}" = 1 ]; then echo "[dry-run] would comment on $repo#$pr:"; printf '%s\n' "$block"; return; fi
    printf '%s' "$block" | gh pr comment "$pr" --repo "$repo" --body-file -
    return
  fi

  local body clean new
  body=$(gh pr view "$pr" --repo "$repo" --json body --jq .body)
  # Strip any prior proofshot block (idempotent re-runs). Normalize CR first so
  # markers submitted via the web UI (CRLF line endings) still match exactly;
  # the trailing newline of $clean is already dropped by command substitution.
  clean=$(printf '%s' "$body" | awk -v s="$MARK_START" -v e="$MARK_END" '
    { sub(/\r$/, "") }
    $0==s{skip=1; next} $0==e{skip=0; next} !skip{print}')
  new="${clean}"$'\n\n'"$block"
  if [ "${PROOFSHOT_DRYRUN:-0}" = 1 ]; then echo "[dry-run] would set $repo#$pr body to:"; printf '%s\n' "$new"; return; fi
  printf '%s' "$new" | gh pr edit "$pr" --repo "$repo" --body-file -
  echo "embedded ${#items[@]} image(s) into $repo#$pr"
}

case "${1:-}" in
  upload) shift; cmd_upload "$@";;
  embed)  shift; cmd_embed "$@";;
  ""|-h|--help) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//';;
  *) die "unknown command '$1' (use: upload | embed)";;
esac
