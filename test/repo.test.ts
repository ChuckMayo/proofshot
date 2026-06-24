import { describe, expect, it } from "vitest";
import { parseRepo } from "../src/repo.js";

describe("parseRepo", () => {
  const cases: [string, string | null][] = [
    ["git@github.com:owner/repo.git", "owner/repo"],
    ["git@github.com:owner/repo", "owner/repo"],
    ["https://github.com/owner/repo.git", "owner/repo"],
    ["https://github.com/owner/repo", "owner/repo"],
    ["ssh://git@github.com/owner/repo.git", "owner/repo"],
    ["ssh://git@github.com:22/owner/repo.git", "owner/repo"],
    ["https://x-access-token:TOKEN@github.com/owner/repo.git", "owner/repo"],
    ["https://github.com/owner/repo/", "owner/repo"],
    ["https://github.com/owner/repo.git/", "owner/repo"],
    ["git@github.com:owner/repo.git/", "owner/repo"],
    ["git@github.com:Org-Name/Repo.Name.git", "Org-Name/Repo.Name"],
    ["not a url", null],
  ];
  for (const [url, expected] of cases) {
    it(`parses ${url} -> ${expected}`, () => {
      expect(parseRepo(url)).toBe(expected);
    });
  }
});
