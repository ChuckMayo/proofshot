import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Reset any vi.stubGlobal('fetch', ...) before each test so stubs never leak.
    unstubGlobals: true,
  },
});
