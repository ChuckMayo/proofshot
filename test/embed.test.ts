import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  MARK_END,
  MARK_START,
  buildBlock,
  buildNewBody,
  cmdEmbed,
  stripBlock,
} from "../src/embed.js";
import { installFetch, res } from "./helpers.js";

beforeAll(() => {
  process.env.GITHUB_TOKEN = "test-token";
});
beforeEach(() => {
  delete process.env.PROOFSHOT_DRYRUN;
  delete process.env.PROOFSHOT_BRANCH;
});

const count = (s: string, sub: string) => s.split(sub).length - 1;

describe("buildBlock", () => {
  it("matches the byte-exact single-item shape", () => {
    const block = buildBlock("Proof", ["Before=http://x"]);
    expect(block).toBe(
      `${MARK_START}\n## Proof\n\n**Before**\n![Before](http://x)\n${MARK_END}`,
    );
  });

  it("appends one image stanza per item, in order", () => {
    const block = buildBlock("Demo", ["A=http://a", "B=http://b"]);
    expect(block).toBe(
      `${MARK_START}\n## Demo\n` +
        `\n**A**\n![A](http://a)\n` +
        `\n**B**\n![B](http://b)\n` +
        `${MARK_END}`,
    );
  });

  it("splits caption/url on the first '=' only", () => {
    const block = buildBlock("Proof", ["Live=http://h?a=1&b=2"]);
    expect(block).toContain("**Live**");
    expect(block).toContain("![Live](http://h?a=1&b=2)");
  });
});

describe("stripBlock idempotency", () => {
  it("removes a prior block, preserving surrounding text", () => {
    const prior = buildBlock("Proof", ["Before=http://old"]);
    const body = `Intro\n${prior}\nOutro`;
    expect(stripBlock(body)).toBe("Intro\nOutro");
  });

  it("normalizes CRLF markers (web-UI submitted bodies) before matching", () => {
    const prior = buildBlock("Proof", ["Before=http://old"]).replace(/\n/g, "\r\n");
    const body = `Intro\r\n${prior}\r\nOutro`;
    const cleaned = stripBlock(body);
    expect(cleaned).toBe("Intro\nOutro");
    expect(cleaned).not.toContain("\r");
    expect(cleaned).not.toContain("proofshot:start");
  });

  it("re-embed replaces the block instead of duplicating it", () => {
    const original = "Some PR description.";
    const first = buildNewBody(original, buildBlock("Proof", ["A=http://1"]));
    const second = buildNewBody(first, buildBlock("Proof", ["B=http://2"]));
    expect(count(second, "proofshot:start")).toBe(1);
    expect(count(second, "proofshot:end")).toBe(1);
    expect(second).not.toContain("http://1");
    expect(second).toContain("http://2");
    expect(second.startsWith("Some PR description.")).toBe(true);
  });

  it("handles a null PR body", () => {
    const out = buildNewBody(null, buildBlock("Proof", ["A=http://1"]));
    expect(out).toBe(`\n\n${buildBlock("Proof", ["A=http://1"])}`);
  });
});

describe("cmdEmbed (fetch-mocked body path)", () => {
  it("PATCHes a single, replaced block over a prior CRLF block", async () => {
    const prior = buildBlock("Proof", ["Before=http://old"]).replace(/\n/g, "\r\n");
    const existing = `Intro line\r\n${prior}\r\nTail`;
    let patched: string | undefined;
    const { calls } = installFetch((c) => {
      if (c.method === "GET" && c.path === "pulls/42") return res(200, { body: existing });
      if (c.method === "PATCH" && c.path === "pulls/42") {
        patched = c.body.body;
        return res(200, {});
      }
      return res(500, { message: "unexpected" });
    });

    await cmdEmbed(["42", "After=http://new", "--repo", "o/r", "--title", "Proof"]);

    expect(patched).toBeDefined();
    expect(count(patched!, "proofshot:start")).toBe(1);
    expect(count(patched!, "proofshot:end")).toBe(1);
    expect(patched).not.toContain("http://old");
    expect(patched).toContain("http://new");
    expect(patched).toContain("Intro line");
    expect(patched).toContain("Tail");
    expect(patched).not.toContain("\r");
    // exactly one GET + one PATCH
    expect(calls.filter((c) => c.path === "pulls/42").length).toBe(2);
  });

  it("posts a comment via --comment instead of editing the body", async () => {
    let commentBody: string | undefined;
    const { calls } = installFetch((c) => {
      if (c.method === "POST" && c.path === "issues/7/comments") {
        commentBody = c.body.body;
        return res(201, { id: 1 });
      }
      return res(500, { message: "unexpected" });
    });

    await cmdEmbed(["7", "Live=http://x", "--repo", "o/r", "--comment"]);

    expect(commentBody).toBe(buildBlock("Proof", ["Live=http://x"]));
    expect(calls.some((c) => c.path === "pulls/7")).toBe(false); // never touches the body
  });
});
