#!/usr/bin/env node
// proofshot — host UI-proof screenshots on an orphan `ci-proofs` branch and
// embed them in PRs/comments. Zero runtime deps: direct GitHub REST via fetch,
// token from GITHUB_TOKEN || GH_TOKEN. No browser session, no PNGs committed to
// code branches. Renders inline for signed-in members of the repo.
//
//   proofshot upload <png> [--repo OWNER/NAME] [--dest path/in/branch.png]
//       → appends the PNG to the ci-proofs branch and prints a SHA-pinned raw URL.
//
//   proofshot embed <pr> "Caption=URL" ["Caption2=URL2" ...] [--repo R] [--comment] [--title T]
//       → idempotently writes a proof block (between markers) into the PR body,
//         or posts a comment with --comment.
//
// Env: PROOFSHOT_BRANCH (default ci-proofs), PROOFSHOT_DRYRUN=1 (print, don't mutate).

import { cmdEmbed } from "./embed.js";
import { cmdUpload } from "./upload.js";
import { die } from "./util.js";

const HELP = `proofshot — PR screenshot evidence with zero binaries in git history

  proofshot upload <png> [--repo OWNER/NAME] [--dest path/in/branch.png]
      Append the PNG to the ci-proofs branch; prints a SHA-pinned raw URL.

  proofshot embed <pr> "Caption=URL" [...] [--repo R] [--title T] [--comment]
      Idempotently embed proof images into a PR body (or a comment).

Env: PROOFSHOT_BRANCH (default ci-proofs), PROOFSHOT_DRYRUN=1 (print, no mutation).
Auth: GITHUB_TOKEN || GH_TOKEN (needs repo / contents:write). Try: export GITHUB_TOKEN=$(gh auth token)`;

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case "upload":
      await cmdUpload(rest);
      break;
    case "embed":
      await cmdEmbed(rest);
      break;
    case undefined:
    case "-h":
    case "--help":
      console.log(HELP);
      break;
    default:
      die(`unknown command '${cmd}' (use: upload | embed)`);
  }
}

main().catch((err) => {
  die(err instanceof Error ? err.message : String(err));
});
