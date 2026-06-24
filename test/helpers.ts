import { vi } from "vitest";

export interface Call {
  method: string;
  /** Path after `/repos/{owner}/{repo}/`. */
  path: string;
  url: string;
  body: any;
}

/** Build a fetch-style Response with a JSON (or empty) body. */
export function res(status: number, json?: unknown): Response {
  return new Response(json === undefined ? "" : JSON.stringify(json), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Stub global fetch with a handler that receives a normalized {method, path,
 * body} for each GitHub API call and returns a Response. Records every call.
 */
export function installFetch(handler: (call: Call, index: number) => Response) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: any, init: any = {}) => {
    const url = String(input);
    const method = (init.method ?? "GET").toUpperCase();
    const path = url.replace(/^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\//, "");
    const body = init.body ? JSON.parse(init.body) : undefined;
    const call: Call = { method, path, url, body };
    calls.push(call);
    return handler(call, calls.length - 1);
  });
  vi.stubGlobal("fetch", fn);
  return { calls, fn };
}
