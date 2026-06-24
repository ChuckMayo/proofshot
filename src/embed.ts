import { getPullBody, postComment, setPullBody } from "./github.js";
import { resolveRepo } from "./repo.js";
import { die } from "./util.js";

// Markers are part of the public contract — never change these strings.
export const MARK_START = "<!-- proofshot:start -->";
export const MARK_END = "<!-- proofshot:end -->";

/**
 * Build the proof block. Shape (byte-for-byte) matches the bash version:
 *
 *   <!-- proofshot:start -->
 *   ## <title>
 *
 *   **<cap>**
 *   ![<cap>](<url>)
 *   <!-- proofshot:end -->
 *
 * Each item is "Caption=URL"; the caption is everything before the first '='.
 */
export function buildBlock(title: string, items: string[]): string {
  let block = `${MARK_START}\n## ${title}\n`;
  for (const it of items) {
    const eq = it.indexOf("=");
    const cap = eq < 0 ? it : it.slice(0, eq);
    const url = eq < 0 ? it : it.slice(eq + 1);
    block += `\n**${cap}**\n![${cap}](${url})\n`;
  }
  block += MARK_END;
  return block;
}

/**
 * Remove any prior proofshot block so re-runs are idempotent. Normalizes a
 * trailing CR on every line first, so markers submitted via the web UI (CRLF
 * endings) still match exactly. Lines strictly between the markers (and the
 * marker lines themselves) are dropped.
 */
export function stripBlock(body: string): string {
  const out: string[] = [];
  let skip = false;
  for (const raw of body.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (line === MARK_START) {
      skip = true;
      continue;
    }
    if (line === MARK_END) {
      skip = false;
      continue;
    }
    if (!skip) out.push(line);
  }
  return out.join("\n");
}

/** Strip any prior block, then append the new one after a blank line. */
export function buildNewBody(rawBody: string | null, block: string): string {
  const clean = stripBlock(rawBody ?? "").replace(/\n+$/, "");
  return `${clean}\n\n${block}`;
}

/** Run `proofshot embed <pr> "Cap=URL"... [--repo R] [--title T] [--comment]`. */
export async function cmdEmbed(args: string[]): Promise<void> {
  const pr = args[0];
  if (!pr) die("embed: pass a PR number");

  let repo = "";
  let title = "Proof";
  let comment = false;
  const items: string[] = [];
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === "--repo") repo = args[++i] ?? "";
    else if (a === "--title") title = args[++i] ?? "";
    else if (a === "--comment") comment = true;
    else items.push(a);
  }
  if (items.length === 0) die('embed: pass at least one "Caption=URL"');
  repo = resolveRepo(repo);

  const block = buildBlock(title, items);
  const dry = process.env.PROOFSHOT_DRYRUN === "1";

  if (comment) {
    if (dry) {
      console.log(`[dry-run] would comment on ${repo}#${pr}:`);
      console.log(block);
      return;
    }
    await postComment(repo, pr, block);
    console.log(`commented on ${repo}#${pr}`);
    return;
  }

  const body = await getPullBody(repo, pr);
  const newBody = buildNewBody(body, block);
  if (dry) {
    console.log(`[dry-run] would set ${repo}#${pr} body to:`);
    console.log(newBody);
    return;
  }
  await setPullBody(repo, pr, newBody);
  console.log(`embedded ${items.length} image(s) into ${repo}#${pr}`);
}
